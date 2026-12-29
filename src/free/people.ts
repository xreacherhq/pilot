import { randomBytes } from "node:crypto";
import { resolveMx } from "node:dns/promises";
import { writeFileSync } from "node:fs";
import { connect } from "node:net";
import { hostname } from "node:os";
import { resolve } from "node:path";
import type { Duplex } from "node:stream";

import { callXreacher, signedIn } from "./account.js";
import { addFacts, all, type Fact, get, getKey, json, run, setKey } from "./db.js";
import type { Company } from "./sources.js";
import { type Fetch, getJson, hostOf, webSearch } from "./web.js";

/** Decision makers, their emails and the lead list. */

export type Candidate = { name: string; title?: string; company?: string; linkedin?: string; x?: string; snippet?: string };

/** "Jane Doe - CEO - Acme | LinkedIn" and "Jane Doe – Founder at Acme – LinkedIn" */
export function parseLinkedInTitle(title: string): Omit<Candidate, "linkedin"> | null {
  const t = title.replace(/\s*[|–-]\s*LinkedIn.*$/i, "").trim();
  const parts = t.split(/\s[-–|]\s/).map((p) => p.trim()).filter(Boolean);
  if (!parts.length || parts[0].split(" ").length > 5) return null;
  const [name, a, b] = parts;
  const at = a?.match(/^(.*?)\s+(?:at|@)\s+(.*)$/i);
  return at ? { name, title: at[1], company: at[2] } : { name, title: a, company: b };
}

/** "Jane Doe (@jane) / X" and "Jane Doe (@jane) on X: ..." */
export function parseXTitle(title: string, url: string): Candidate | null {
  const m = title.match(/^(.*?)\s*\(@([A-Za-z0-9_]{1,15})\)/);
  const handle = m?.[2] ?? url.match(/(?:x|twitter)\.com\/([A-Za-z0-9_]{1,15})(?:[/?]|$)/)?.[1];
  if (!handle || /^(home|search|i|intent|share|hashtag)$/i.test(handle)) return null;
  return { name: (m?.[1] ?? handle).trim(), x: `https://x.com/${handle}` };
}

const DEFAULT_TITLES = ["founder", "co-founder", "CEO", "owner", "managing director"];

/** The people who decide at a company: LinkedIn and X profiles found by web search. */
export async function findPeople(q: { company: string; domain?: string; titles?: string[]; limit?: number }, f: Fetch = fetch): Promise<Candidate[]> {
  const titles = q.titles?.length ? q.titles : DEFAULT_TITLES;
  const who = titles.map((t) => `"${t}"`).join(" OR ");
  const out = new Map<string, Candidate>();
  const li = await webSearch(`site:linkedin.com/in "${q.company}" (${who})`, 10, f);
  for (const r of li) {
    if (!/linkedin\.com\/in\//i.test(r.url)) continue;
    const p = parseLinkedInTitle(r.title);
    if (!p) continue;
    if (!`${r.title} ${r.snippet}`.toLowerCase().includes(q.company.toLowerCase().split(" ")[0])) continue;
    out.set(p.name.toLowerCase(), { ...p, linkedin: r.url.replace(/[?#].*$/, ""), snippet: r.snippet.slice(0, 200) });
  }
  try {
    const xs = await webSearch(`(site:x.com OR site:twitter.com) "${q.company}" (${who})`, 8, f);
    for (const r of xs) {
      const p = parseXTitle(r.title, r.url);
      if (!p) continue;
      const known = out.get(p.name.toLowerCase());
      if (known) known.x = p.x;
      else out.set(p.name.toLowerCase(), { ...p, company: q.company, snippet: r.snippet.slice(0, 200) });
    }
  } catch {
    // LinkedIn results are enough
  }
  return [...out.values()].slice(0, q.limit ?? 10);
}

const clean = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z]/g, "");

/** The usual address shapes for a person at a domain, most common first. */
export function emailShapes(name: string, domain: string): string[] {
  const parts = name.trim().split(/\s+/).map(clean).filter(Boolean);
  if (!parts.length) return [];
  const first = parts[0];
  const last = parts.length > 1 ? parts[parts.length - 1] : "";
  const shapes = last
    ? [`${first}.${last}`, first, `${first[0]}${last}`, `${first}${last}`, `${first[0]}.${last}`, `${first}_${last}`, `${first}${last[0]}`, last]
    : [first];
  return [...new Set(shapes)].map((s) => `${s}@${domain}`);
}

/** The shape a company uses, learned from addresses on its site that match someone's name. */
export function learnShape(known: string[], people: string[]): string | null {
  for (const email of known) {
    const local = email.split("@")[0];
    for (const name of people) {
      const idx = emailShapes(name, "x").map((e) => e.split("@")[0]).indexOf(local);
      if (idx >= 0) return ["first.last", "first", "flast", "firstlast", "f.last", "first_last", "firstl", "last"][idx];
    }
  }
  return null;
}

const SHAPE_INDEX: Record<string, number> = { "first.last": 0, first: 1, flast: 2, firstlast: 3, "f.last": 4, first_last: 5, firstl: 6, last: 7 };

/** A domain's mail servers, best first: [] when it takes no mail, null when DNS couldn't be asked. */
export type Mx = (domain: string) => Promise<string[] | null>;
const mxHosts: Mx = async (domain) => {
  try {
    return (await resolveMx(domain)).sort((a, b) => a.priority - b.priority).map((m) => m.exchange).filter(Boolean);
  } catch (e: any) {
    return e?.code === "ENODATA" || e?.code === "ENOTFOUND" ? [] : null;
  }
};

/**
 * Likely work emails, best first: an address on the company's site that fits the name, then the
 * shape the site's addresses use, then the common shapes. All of them are guesses until checked.
 */
export async function guessEmail(name: string, domainIn: string, mx: Mx = mxHosts) {
  const domain = hostOf(domainIn);
  const hosts = await mx(domain);
  const known = json<string[]>(get("SELECT emails FROM companies WHERE domain = ?", domain)?.emails, []);
  const names = all("SELECT name FROM people WHERE domain = ? AND name IS NOT NULL", domain).map((p) => p.name);
  const guesses = emailShapes(name, domain);
  const onSite = known.find((e) => guesses.includes(e)) ?? null;
  const shape = learnShape(known, [...names, name]);
  if (shape !== null && SHAPE_INDEX[shape] < guesses.length) guesses.unshift(...guesses.splice(SHAPE_INDEX[shape], 1));
  if (onSite) guesses.unshift(...guesses.splice(guesses.indexOf(onSite), 1));
  const evidence = onSite ? "on_site" : shape ? "site_pattern" : "common_shape";
  const accepts = hosts === null ? null : hosts.length > 0;
  return { domain, accepts_mail: accepts, evidence, shape, guesses: accepts === false ? [] : guesses.slice(0, 4), label: "guess", next: "verify_email on the first guess" };
}

export type Verdict = { email: string; status: "valid" | "invalid" | "catch_all" | "risky" | "guess"; by: string; detail?: string };

/** Something that opens a TCP connection (tests pass a fake). */
export type Dial = (port: number, host: string) => Duplex;

type Reply = { code: number; text: string };

/** One SMTP conversation up to RCPT (no mail is sent): the server's answer to each address. */
export async function smtpRcpt(host: string, rcpts: string[], dial: Dial = (port, h) => connect(port, h), connectMs = 5_000, totalMs = 15_000): Promise<Reply[]> {
  const sock = dial(25, host);
  let connected = false;
  const queue: (Reply | Error)[] = [];
  let wake: (() => void) | null = null;
  const add = (x: Reply | Error) => (queue.push(x), wake?.(), (wake = null));
  const fail = (msg: string) => add(Object.assign(new Error(msg), { connect: !connected }));
  let buf = "";
  let text = "";
  sock.on("connect", () => (connected = true));
  sock.on("data", (d) => {
    connected = true;
    buf += String(d);
    for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n")) {
      const line = buf.slice(0, i).replace(/\r$/, "");
      buf = buf.slice(i + 1);
      text += (text ? " " : "") + line.slice(4);
      if (line[3] !== "-") add({ code: Number(line.slice(0, 3)), text }), (text = "");
    }
  });
  sock.on("error", (e) => fail(e.message));
  sock.on("close", () => fail("closed"));
  const t1 = setTimeout(() => !connected && (fail("no answer on port 25"), sock.destroy()), connectMs);
  const t2 = setTimeout(() => (fail("timed out"), sock.destroy()), totalMs);
  const next = async (): Promise<Reply> => {
    while (!queue.length) await new Promise<void>((r) => (wake = r));
    const x = queue.shift()!;
    if (x instanceof Error) throw x;
    return x;
  };
  const say = (line: string) => (sock.write(`${line}\r\n`), next());
  try {
    const refused = (r: Reply) => Object.assign(new Error(`${r.code} ${r.text}`), { refused: true });
    const hello = await next();
    if (hello.code !== 220) throw refused(hello);
    const helo = hostname().includes(".") ? hostname() : "localhost.localdomain";
    if ((await say(`EHLO ${helo}`)).code >= 400 && (await say(`HELO ${helo}`)).code >= 400) throw refused({ code: 500, text: "HELO refused" });
    const from = await say("MAIL FROM:<>");
    if (from.code >= 400) throw refused(from);
    const out: Reply[] = [];
    for (const to of rcpts) out.push(await say(`RCPT TO:<${to}>`));
    sock.write("QUIT\r\n");
    return out;
  } finally {
    clearTimeout(t1);
    clearTimeout(t2);
    sock.destroy();
  }
}

// The server turned away this computer (a home IP on a blocklist), not the address.
const IP_REFUSED = /spamhaus|blocked using|block ?list|black ?list|policy|reputation|\bpbl\b|dynamic ip|residential|access denied|client host/i;

/**
 * Asks the domain's mail server whether it takes the address, and a random one (catch-all).
 * Only when this computer can reach port 25: most home internet blocks it, so a failed
 * connection is remembered for a week and checks fall back to MX only.
 */
export async function smtpCheck(email: string, mx: string, dial?: Dial): Promise<Verdict | null> {
  const blocked = getKey("smtp_port25_blocked");
  if (blocked && Date.now() - Date.parse(blocked) < 7 * 86_400_000) return null;
  const domain = email.split("@")[1];
  let real: Reply;
  let random: Reply;
  try {
    [real, random] = await smtpRcpt(mx, [email, `xr-${randomBytes(6).toString("hex")}@${domain}`], dial);
  } catch (e: any) {
    if (e?.connect || (e?.refused && IP_REFUSED.test(e.message))) setKey("smtp_port25_blocked", new Date().toISOString());
    return null;
  }
  const ipRefused = [real, random].filter((r) => r.code >= 500 && IP_REFUSED.test(r.text)).length;
  if (ipRefused === 2) setKey("smtp_port25_blocked", new Date().toISOString()); // every address refused: it's this computer
  if (ipRefused) return null;
  const ok = (r: Reply) => r.code >= 200 && r.code < 300;
  if (ok(real) && ok(random)) return { email, status: "catch_all", by: "smtp", detail: "the domain accepts any address, so this one can't be confirmed" };
  if (ok(real) && random.code >= 500) return { email, status: "valid", by: "smtp", detail: `${mx} accepts it and refuses a made-up address` };
  if (real.code >= 500) return { email, status: "invalid", by: "smtp", detail: `${real.code} ${real.text}`.slice(0, 160) };
  return { email, status: "risky", by: "smtp", detail: `${mx} answered ${real.code}: try again later` };
}

const catchAllKey = (domain: string) => `catch_all:${domain}`;

/**
 * Checks an address, the best way available: the user's Reoon or ZeroBounce key; else the
 * signed-in Xreacher account (500 free a month); else the domain's mail server directly when
 * port 25 is open; else only whether the domain takes mail (a guess, never shown as checked).
 * A domain found catch-all is remembered for 30 days, so its other addresses cost no checks.
 */
export async function verifyEmail(email: string, f: Fetch = fetch, net: { mx?: Mx; dial?: Dial } = {}): Promise<Verdict> {
  const domain = email.split("@")[1] ?? "";
  const known = getKey(catchAllKey(domain));
  if (known && Date.now() - Date.parse(known) < 30 * 86_400_000) return { email, status: "catch_all", by: "remembered", detail: `${domain} accepts any address (checked ${known.slice(0, 10)})` };
  const v = await check(email, domain, f, net);
  if (v.status === "catch_all") setKey(catchAllKey(domain), new Date().toISOString());
  return v;
}

async function check(email: string, domain: string, f: Fetch, net: { mx?: Mx; dial?: Dial }): Promise<Verdict> {
  const reoon = getKey("reoon_api_key");
  if (reoon) {
    const j = await getJson(`https://emailverifier.reoon.com/api/v1/verify?email=${encodeURIComponent(email)}&key=${encodeURIComponent(reoon)}&mode=power`, f);
    const s = String(j.status ?? "").toLowerCase();
    return { email, by: "reoon", status: s === "safe" || s === "valid" ? "valid" : s === "invalid" || s === "disabled" || s === "spamtrap" ? "invalid" : s === "catch_all" ? "catch_all" : "risky", detail: s };
  }
  const zb = getKey("zerobounce_api_key");
  if (zb) {
    const j = await getJson(`https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(zb)}&email=${encodeURIComponent(email)}`, f);
    const s = String(j.status ?? "").toLowerCase();
    return { email, by: "zerobounce", status: s === "valid" ? "valid" : s === "invalid" || s === "spamtrap" || s === "abuse" || s === "do_not_mail" ? "invalid" : s === "catch-all" ? "catch_all" : "risky", detail: s };
  }
  if (signedIn()) {
    const r = JSON.parse(await callXreacher("check_email", { email }, f));
    const status = ["valid", "invalid", "catch_all"].includes(r.status) ? r.status : "risky";
    return { email, by: "xreacher", status, detail: r.free_checks_left != null ? `${r.free_checks_left} free checks left this month` : r.detail };
  }
  const hosts = await (net.mx ?? mxHosts)(domain);
  if (hosts && !hosts.length) return { email, status: "invalid", by: "mx", detail: `${domain} takes no email (no MX record)` };
  const smtp = hosts ? await smtpCheck(email, hosts[0], net.dial) : null;
  if (smtp) return smtp;
  return {
    email,
    status: "guess",
    by: "mx",
    detail: `not checked (${hosts ? "the domain takes email" : "DNS didn't answer"}): run \`xr login\` (free, 500 checks a month) or set_key reoon_api_key (600 free a month)`,
  };
}

/** save_leads' facts: strings or { fact, source_url (or source/url), seen_at, kind }. */
const leadFacts = (facts: unknown): Partial<Fact>[] =>
  (Array.isArray(facts) ? facts : []).map((f: any) => (typeof f === "string" ? { fact: f } : { fact: f?.fact, source_url: f?.source_url ?? f?.source ?? f?.url, seen_at: f?.seen_at, kind: f?.kind }));

/** What find_companies learned about a company, as facts with where it came from. */
export function sourceFacts(c: Company): Partial<Fact>[] {
  const x: any = c.extra ?? {};
  if (c.source === "yc") return [{ fact: `Y Combinator ${x.batch ?? ""} company${x.team_size ? `, team of ${x.team_size}` : ""}${x.hiring ? ", hiring" : ""}${c.about ? `: ${c.about}` : ""}`, source_url: x.yc_url ?? null, kind: x.hiring ? "hiring" : "source" }];
  if (c.source.startsWith("jobs:"))
    return ((x.jobs as string[]) ?? []).slice(0, 5).map((j) => {
      const m = j.match(/^(.*) \((https?:\/\/[^)]+)\)$/);
      return { fact: `Job post: ${m?.[1] ?? j}`, source_url: m?.[2] ?? null, kind: "hiring" };
    });
  if (c.source === "osm") return [{ fact: `Listed on OpenStreetMap${c.location ? ` at ${c.location}` : ""}`, source_url: x.osm ? `https://www.openstreetmap.org/${x.osm}` : null, kind: "source" }];
  return c.about ? [{ fact: c.about, source_url: c.website ?? null, kind: "source" }] : [];
}

/** Saves people (and updates the ones already there, matched by email, then LinkedIn, then name + domain). */
export function saveLeads(people: any[], list?: string): { added: number; updated: number } {
  let added = 0;
  let updated = 0;
  for (const p of people) {
    const email = p.email ? String(p.email).toLowerCase().trim() : null;
    const domain = p.domain ? hostOf(p.domain) : email ? email.split("@")[1] : null;
    const old =
      (email && get("SELECT * FROM people WHERE email = ?", email)) ||
      (p.linkedin && get("SELECT * FROM people WHERE linkedin = ?", p.linkedin)) ||
      (p.name && domain && get("SELECT * FROM people WHERE name = ? AND domain = ?", p.name, domain));
    const v = (k: string) => (p[k] === undefined || p[k] === "" ? old?.[k] ?? null : p[k]);
    if (old) {
      run(
        `UPDATE people SET domain=?, name=?, title=?, email=?, email_status=?, linkedin=?, x=?, timezone=?, status=?, source=?, notes=?, list=?, updated_at=datetime('now') WHERE id=?`,
        domain ?? old.domain, v("name"), v("title"), email ?? old.email, v("email_status"), v("linkedin"), v("x"), v("timezone"), v("status"), v("source"), v("notes"), list ?? v("list"), old.id,
      );
      addFacts("people", old.id, leadFacts(p.facts));
      updated++;
    } else {
      const r = run(
        `INSERT INTO people (domain, name, title, email, email_status, linkedin, x, timezone, status, source, notes, list) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        domain, p.name ?? null, p.title ?? null, email, p.email_status ?? (email ? "guess" : null), p.linkedin ?? null, p.x ?? null, p.timezone ?? null, p.status ?? "new", p.source ?? null, p.notes ?? null, list ?? p.list ?? null,
      );
      addFacts("people", Number(r.lastInsertRowid), leadFacts(p.facts));
      added++;
    }
  }
  return { added, updated };
}

export function listLeads(q: { list?: string; status?: string; email_status?: string; domain?: string; search?: string; limit?: number }): any[] {
  const where: string[] = [];
  const params: any[] = [];
  if (q.list) where.push("p.list = ?"), params.push(q.list);
  if (q.status) where.push("p.status = ?"), params.push(q.status);
  if (q.email_status) where.push("p.email_status = ?"), params.push(q.email_status);
  if (q.domain) where.push("p.domain = ?"), params.push(hostOf(q.domain));
  if (q.search) where.push("(p.name LIKE ? OR p.title LIKE ? OR c.name LIKE ? OR p.domain LIKE ?)"), params.push(...Array(4).fill(`%${q.search}%`));
  return all(
    `SELECT p.id, p.name, p.title, p.email, p.email_status, p.linkedin, p.x, p.timezone, p.status, p.list, p.domain, p.source, p.notes, c.name AS company, c.signals, p.facts, c.facts AS company_facts
     FROM people p LEFT JOIN companies c ON c.domain = p.domain ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY p.id DESC LIMIT ?`,
    ...params,
    Math.min(q.limit ?? 100, 5000),
  ).map(({ company_facts, ...r }) => ({ ...r, signals: json(r.signals, {}), facts: [...json<Fact[]>(r.facts, []), ...json<Fact[]>(company_facts, [])].slice(0, 12) }));
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Instantly, Smartlead and HeyReach map these column names by themselves. */
const SEQUENCER = ["email", "first_name", "last_name", "company", "website", "title", "linkedin", "fit_reason", "source", "email_confidence", "signal_1", "signal_url", "signal_date"];

// Which fact makes the best opener: a reason to write now first, the plain description last.
const KIND_RANK = ["hiring", "funding", "news", "post", "ads", "note", "source", "tech", "booking", "site", "about"];
const rank = (f: Fact) => (KIND_RANK.includes(f.kind) ? KIND_RANK.indexOf(f.kind) : KIND_RANK.indexOf("note"));

/** A lead as a sequencer row: the name split, the notes as the fit reason, the check as a label, the best fact as signal_1. */
const sequencerRow = (r: any) => {
  const [first = "", ...last] = String(r.name ?? "").trim().split(/\s+/);
  const confidence = ["valid", "catch_all", "invalid"].includes(r.email_status) ? r.email_status : ["risky", "unknown"].includes(r.email_status) ? "risky" : r.email ? "guess" : "";
  const signal = [...(r.facts as Fact[])].sort((a, b) => rank(a) - rank(b) || b.seen_at.localeCompare(a.seen_at))[0];
  return {
    ...r,
    first_name: first,
    last_name: last.join(" "),
    company: r.company ?? r.domain,
    website: r.domain ? `https://${r.domain}` : "",
    fit_reason: r.notes,
    email_confidence: confidence,
    signal_1: signal?.fact ?? "",
    signal_url: signal?.source_url ?? "",
    signal_date: signal?.seen_at ?? "",
  };
};

/** A CSV of the leads (any sequencer or Xreacher's CSV import takes it). format "sequencer": the columns sequencers import as they are. */
export function exportLeads(path: string, q: Parameters<typeof listLeads>[0] & { format?: string }): { path: string; rows: number } {
  const seq = q.format === "sequencer";
  const rows = listLeads({ ...q, limit: q.limit ?? 5000 }).map((r) => (seq ? sequencerRow(r) : r));
  const cols = seq ? SEQUENCER : ["name", "title", "company", "domain", "email", "email_status", "linkedin", "x", "timezone", "status", "list", "signals", "facts"];
  const file = resolve(path);
  writeFileSync(file, [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n");
  return { path: file, rows: rows.length };
}
