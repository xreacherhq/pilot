import { resolveMx } from "node:dns/promises";
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";

import { callXreacher, signedIn } from "./account.js";
import { all, get, getKey, json, run } from "./db.js";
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

/** Best guesses for someone's work email, with whether the domain takes mail at all. */
export async function guessEmail(name: string, domainIn: string): Promise<{ domain: string; accepts_mail: boolean; shape: string | null; guesses: string[] }> {
  const domain = hostOf(domainIn);
  let mx = false;
  try {
    mx = (await resolveMx(domain)).length > 0;
  } catch {
    mx = false;
  }
  const company = get("SELECT emails FROM companies WHERE domain = ?", domain);
  const names = all("SELECT name FROM people WHERE domain = ? AND name IS NOT NULL", domain).map((p) => p.name);
  const shape = learnShape(json<string[]>(company?.emails, []), [...names, name]);
  const guesses = emailShapes(name, domain);
  if (shape !== null && SHAPE_INDEX[shape] < guesses.length) guesses.unshift(...guesses.splice(SHAPE_INDEX[shape], 1));
  return { domain, accepts_mail: mx, shape, guesses: mx ? guesses.slice(0, 4) : [] };
}

export type Verdict = { email: string; status: "valid" | "invalid" | "risky" | "catch_all" | "unknown"; by: string; detail?: string };

/** Checks an address: with a Reoon or ZeroBounce key, else through the signed-in Xreacher account. */
export async function verifyEmail(email: string, f: Fetch = fetch): Promise<Verdict> {
  const reoon = getKey("reoon_api_key");
  if (reoon) {
    const j = await getJson(`https://emailverifier.reoon.com/api/v1/verify?email=${encodeURIComponent(email)}&key=${encodeURIComponent(reoon)}&mode=power`, f);
    const s = String(j.status ?? "").toLowerCase();
    return { email, by: "reoon", status: s === "safe" || s === "valid" ? "valid" : s === "invalid" || s === "disabled" || s === "spamtrap" ? "invalid" : s === "catch_all" ? "catch_all" : s === "unknown" ? "unknown" : "risky", detail: s };
  }
  const zb = getKey("zerobounce_api_key");
  if (zb) {
    const j = await getJson(`https://api.zerobounce.net/v2/validate?api_key=${encodeURIComponent(zb)}&email=${encodeURIComponent(email)}`, f);
    const s = String(j.status ?? "").toLowerCase();
    return { email, by: "zerobounce", status: s === "valid" ? "valid" : s === "invalid" || s === "spamtrap" || s === "abuse" || s === "do_not_mail" ? "invalid" : s === "catch-all" ? "catch_all" : s === "unknown" ? "unknown" : "risky", detail: s };
  }
  if (signedIn()) {
    const r = JSON.parse(await callXreacher("check_email", { email }, f));
    const status = ["valid", "invalid", "catch_all"].includes(r.status) ? r.status : "unknown";
    return { email, by: "xreacher", status, detail: r.free_checks_left != null ? `${r.free_checks_left} free checks left this month` : r.detail };
  }
  throw new Error("No way to check emails yet: run `xr login` (free account: email checks included), or add your own checker key with set_key reoon_api_key (600 free a month) or zerobounce_api_key.");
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
      updated++;
    } else {
      run(
        `INSERT INTO people (domain, name, title, email, email_status, linkedin, x, timezone, status, source, notes, list) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
        domain, p.name ?? null, p.title ?? null, email, p.email_status ?? (email ? "guess" : null), p.linkedin ?? null, p.x ?? null, p.timezone ?? null, p.status ?? "new", p.source ?? null, p.notes ?? null, list ?? p.list ?? null,
      );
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
    `SELECT p.id, p.name, p.title, p.email, p.email_status, p.linkedin, p.x, p.timezone, p.status, p.list, p.domain, p.source, p.notes, c.name AS company, c.signals
     FROM people p LEFT JOIN companies c ON c.domain = p.domain ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
     ORDER BY p.id DESC LIMIT ?`,
    ...params,
    Math.min(q.limit ?? 100, 5000),
  ).map((r) => ({ ...r, signals: json(r.signals, {}) }));
}

const csvCell = (v: unknown) => {
  const s = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** Instantly, Smartlead and HeyReach map these column names by themselves. */
const SEQUENCER = ["email", "first_name", "last_name", "company", "website", "title", "linkedin", "fit_reason", "source", "email_confidence"];

/** A lead as a sequencer row: the name split, the notes as the fit reason, the check as valid / risky / guess. */
const sequencerRow = (r: any) => {
  const [first = "", ...last] = String(r.name ?? "").trim().split(/\s+/);
  const confidence = r.email_status === "valid" ? "valid" : ["catch_all", "risky", "unknown"].includes(r.email_status) ? "risky" : r.email ? "guess" : "";
  return { ...r, first_name: first, last_name: last.join(" "), company: r.company ?? r.domain, website: r.domain ? `https://${r.domain}` : "", fit_reason: r.notes, email_confidence: confidence };
};

/** A CSV of the leads (any sequencer or Xreacher's CSV import takes it). format "sequencer": the columns sequencers import as they are. */
export function exportLeads(path: string, q: Parameters<typeof listLeads>[0] & { format?: string }): { path: string; rows: number } {
  const seq = q.format === "sequencer";
  const rows = listLeads({ ...q, limit: q.limit ?? 5000 }).map((r) => (seq ? sequencerRow(r) : r));
  const cols = seq ? SEQUENCER : ["name", "title", "company", "domain", "email", "email_status", "linkedin", "x", "timezone", "status", "list", "signals"];
  const file = resolve(path);
  writeFileSync(file, [cols.join(","), ...rows.map((r) => cols.map((c) => csvCell(r[c])).join(","))].join("\n") + "\n");
  return { path: file, rows: rows.length };
}
