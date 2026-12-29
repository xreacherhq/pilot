import { createHash } from "node:crypto";

import { all, type Fact, get, getKey, json, run, setKey } from "./db.js";
import { type Incoming, type Mailbox, mailbox, mailboxes, readInbox, sendMail, stripQuoted } from "./mail.js";

/**
 * The outbox: sequences queued per person, sent from the user's mailboxes inside each
 * mailbox's daily cap and the recipient's working hours, stopped when they reply.
 */

// ---- the pre-send check (no model) ----

const PLACEHOLDER = /\{\{[^}]*\}\}|\{\s*(first_?name|last_?name|name|company|title|city)\s*\}|\[\s*(first_?name|last_?name|full_?name|name|company|title|your name|insert[^\]]*)\s*\]|<\s*(first_?name|name|company)\s*>|\bXX+\b|lorem ipsum/i;
const NAME_LEFT = /\b(hi|hey|hello|dear)\s+(name|first ?name|there name)\b[,!]?/i;
const SPAM = /\b(100% free|act now|risk[- ]free|guaranteed?|click here|buy now|limited time|no obligation|winner|cash bonus|double your|earn \$|make money|order now|special promotion|this isn'?t spam|urgent response)\b|\${3,}|!!!/i;

// Lines that read as AI-written or templated and cut replies.
const SLOP = /\b(i hope (this|my) (email|message|note) finds you( well)?|hope this finds you well|i hope you('| a)re (doing )?well|i came across your (profile|company|website|post|page)|i wanted to reach out|in today's fast[- ]paced)\b/i;
const QUICK_OPENER = /^\s*(?:(?:hi|hey|hello|dear)\b[^\n,!]{0,40}[,!]?\s*)?quick question\b/i;

/** AI-sounding lines in a draft (no model). */
export function slopLines(text: string): string[] {
  const out: string[] = [];
  const s = text.match(SLOP);
  if (s) out.push(`AI-sounding line "${s[0]}": cut it or say something specific to them`);
  if (QUICK_OPENER.test(text)) out.push(`"quick question" as the opener reads as a template: open with the reason you're writing`);
  const dashes = (text.match(/\u2014/g) ?? []).length;
  if (dashes >= 2) out.push(`${dashes} em dashes read as AI-written: use commas or full stops`);
  return out;
}

/** The approval: a draft's hash when it passed the check. Any edit changes it. */
export const textHash = (subject: string, body: string) => createHash("sha256").update(`${subject}\n${body}`).digest("hex");

export type Check = { ok: boolean; problems: string[] };

export function preSendCheck(e: { to: string; subject: string; body: string; step?: number; email_status?: string | null; person_status?: string | null; allow_catch_all?: boolean }): Check {
  const problems: string[] = [];
  const text = `${e.subject}\n${e.body}`;
  if (!/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(e.to)) problems.push(`"${e.to}" is not an email address`);
  if ((e.step ?? 1) === 1 && !e.subject.trim()) problems.push("no subject");
  if (!e.body.trim()) problems.push("empty body");
  const ph = text.match(PLACEHOLDER);
  if (ph) problems.push(`unfilled placeholder "${ph[0]}"`);
  const nm = text.match(NAME_LEFT);
  if (nm) problems.push(`"${nm[0]}": the name was never filled in`);
  const links = (e.body.match(/https?:\/\/\S+|www\.\S+/gi) ?? []).length;
  if (links > 2) problems.push(`${links} links (keep cold emails to 2 at most)`);
  const words = e.body.trim().split(/\s+/).length;
  if ((e.step ?? 1) === 1 && words > 220) problems.push(`${words} words (a first cold email should stay under ~150)`);
  const spam = text.match(SPAM);
  if (spam) problems.push(`spam-trigger phrase "${spam[0]}"`);
  problems.push(...slopLines(e.body));
  if (e.email_status === "invalid") problems.push("the address was checked and is invalid");
  else if (e.email_status === "catch_all" && !e.allow_catch_all) problems.push("catch-all domain: about half bounce (allow_catch_all to send anyway)");
  else if (e.email_status !== "valid" && e.email_status !== "catch_all") problems.push(`the address isn't verified (${e.email_status || "never checked"}): run verify_email first`);
  if (e.person_status && ["replied", "opted_out", "bounced", "booked", "do_not_contact"].includes(e.person_status)) problems.push(`this person is marked ${e.person_status}`);
  return { ok: problems.length === 0, problems };
}

// ---- working hours ----

/** The next moment inside Mon-Fri 08:00-17:00 in `tz`, from `from` (UTC dates in, UTC out). */
export function nextWindow(from: Date, tz: string, startHour = 8, endHour = 17): Date {
  let t = new Date(from);
  for (let i = 0; i < 24 * 8; i++) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour12: false, weekday: "short", hour: "2-digit" }).formatToParts(t).map((p) => [p.type, p.value]));
    const hour = Number(parts.hour) % 24;
    const weekend = parts.weekday === "Sat" || parts.weekday === "Sun";
    if (!weekend && hour >= startHour && hour < endHour) return t;
    // to the start of the next hour
    t = new Date(Math.floor(t.getTime() / 3_600_000 + 1) * 3_600_000);
  }
  return t;
}

const validTz = (tz: string | null | undefined): string | null => {
  if (!tz) return null;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return tz;
  } catch {
    return null;
  }
};

export const defaultTz = () => validTz(getKey("default_timezone")) ?? Intl.DateTimeFormat().resolvedOptions().timeZone ?? "UTC";

// ---- queueing ----

export type Step = { subject?: string; body: string; wait_days?: number; facts_used?: { fact: string; source?: string; source_url?: string }[] };

// "just raised", "you're hiring", "your recent post": claims that are only true for a while.
const TIMING = /\b(just (raised|closed|launched|announced|hired|posted|opened|released|shipped)|recently (raised|launched|announced|posted|hired|opened)|(you're|you are|they're|they are|is|are) (now )?hiring|your (recent|latest|new) (post|round|raise|launch|funding|article|video|episode)|you (just )?(posted|wrote|shared|announced|launched|raised))\b/i;

const normUrl = (u: string) => u.trim().toLowerCase().replace(/^https?:\/\/(www\.)?/, "").replace(/[?#].*$/, "").replace(/\/$/, "");

/** The saved facts a used fact points to: same URL, or the same text (one inside the other). */
function storedFor(u: { fact: string; source?: string; source_url?: string }, stored: Fact[]): Fact[] {
  const url = u.source_url ?? u.source;
  const text = String(u.fact ?? "").toLowerCase().trim();
  return stored.filter((f) => {
    if (url && f.source_url && normUrl(url) === normUrl(f.source_url)) return true;
    const t = f.fact.toLowerCase();
    return text.length >= 8 && (t.includes(text) || text.includes(t));
  });
}

/** facts_used must point to facts saved on the lead or its company; a timing claim needs one seen in the last 30 days. */
export function factProblems(st: Step, stored: Fact[], now = new Date()): string[] {
  const out: string[] = [];
  const matched = (st.facts_used ?? []).map((u) => {
    const m = storedFor(u, stored);
    if (!m.length) out.push(`fact "${String(u.fact).slice(0, 60)}" isn't in the saved research: save it on the lead first (save_leads facts, with its URL) or cut the claim`);
    return m;
  });
  const timing = `${st.subject ?? ""}\n${st.body}`.match(TIMING);
  const cutoff = new Date(now.getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  if (timing && !matched.flat().some((f) => f.seen_at >= cutoff))
    out.push(`"${timing[0]}" is a timing claim: it needs a fact seen in the last 30 days in facts_used; else cut it and use an honest generic line`);
  return out;
}

/**
 * Queues a sequence for each person: step 1 at `start_at` (or now), each next step `wait_days`
 * after the one before, as a reply in the same thread. Nothing is queued for a person whose
 * emails fail the pre-send check; the problems come back instead.
 */
export function queueSequences(a: {
  sequences: { person_id?: number; email?: string; steps: Step[] }[];
  mailbox?: string;
  campaign?: string;
  start_at?: string;
  allow_catch_all?: boolean;
}): { queued: number; people: number; refused: { who: string; problems: string[] }[] } {
  const boxes = mailboxes();
  if (!boxes.length) throw new Error("No mailbox connected yet: add_mailbox (Gmail, Google Workspace, most hosts) or connect_microsoft (Microsoft 365, Outlook).");
  if (a.mailbox && !mailbox(a.mailbox)) throw new Error(`No mailbox ${a.mailbox}. Connected: ${boxes.map((b) => b.address).join(", ")}`);
  const start = a.start_at ? new Date(a.start_at) : new Date();
  const refused: { who: string; problems: string[] }[] = [];
  let queued = 0;
  let people = 0;
  let rr = 0;
  for (const s of a.sequences) {
    const p = s.person_id ? get("SELECT * FROM people WHERE id = ?", s.person_id) : s.email ? get("SELECT * FROM people WHERE email = ?", s.email.toLowerCase()) : null;
    const to = (p?.email ?? s.email ?? "").toLowerCase();
    const who = p?.name ? `${p.name} <${to}>` : to || `person ${s.person_id}`;
    if (!p) {
      refused.push({ who, problems: ["not in the lead list: save_leads first (with the email and its status)"] });
      continue;
    }
    if (get("SELECT 1 FROM outbox WHERE person_id = ? AND status IN ('queued','sending')", p.id)) {
      refused.push({ who, problems: ["already has emails queued (cancel_emails first to replace them)"] });
      continue;
    }
    const stored = [...json<Fact[]>(p.facts, []), ...json<Fact[]>(get("SELECT facts FROM companies WHERE domain = ?", p.domain)?.facts, [])];
    const problems = s.steps.flatMap((st, i) =>
      [...preSendCheck({ to, subject: st.subject ?? "", body: st.body, step: i + 1, email_status: p.email_status, person_status: p.status, allow_catch_all: a.allow_catch_all }).problems, ...factProblems(st, stored)].map((x) => `step ${i + 1}: ${x}`),
    );
    if (!s.steps.length) problems.push("no steps");
    if (problems.length) {
      refused.push({ who, problems: [...new Set(problems)] });
      continue;
    }
    const box = a.mailbox?.toLowerCase() ?? boxes[rr++ % boxes.length].address;
    let at = new Date(start);
    let firstId: number | null = null;
    const subject1 = s.steps[0].subject ?? "";
    s.steps.forEach((st, i) => {
      if (i > 0) at = new Date(at.getTime() + (st.wait_days ?? 3) * 86_400_000);
      const subject = i === 0 ? subject1 : st.subject || (subject1 ? `Re: ${subject1.replace(/^re:\s*/i, "")}` : "");
      const r = run(
        "INSERT INTO outbox (person_id, mailbox, to_email, subject, body, campaign, step, first_id, send_at, checked_hash, facts) VALUES (?,?,?,?,?,?,?,?,?,?,?)",
        p.id, box, to, subject, st.body, a.campaign ?? null, i + 1, firstId, at.toISOString(), textHash(subject, st.body), st.facts_used?.length ? JSON.stringify(st.facts_used.map((u) => ({ ...u, seen_at: storedFor(u, stored)[0]?.seen_at }))) : null,
      );
      if (i === 0) firstId = Number(r.lastInsertRowid);
      queued++;
    });
    run("UPDATE people SET status = CASE WHEN status = 'new' THEN 'queued' ELSE status END WHERE id = ?", p.id);
    people++;
  }
  return { queued, people, refused };
}

export function cancelEmails(a: { campaign?: string; person_id?: number; email?: string; all?: boolean }): number {
  if (a.all) return Number(run("UPDATE outbox SET status='cancelled', error='cancelled' WHERE status='queued'").changes);
  if (a.campaign) return Number(run("UPDATE outbox SET status='cancelled', error='cancelled' WHERE status='queued' AND campaign = ?", a.campaign).changes);
  const id = a.person_id ?? get("SELECT id FROM people WHERE email = ?", (a.email ?? "").toLowerCase())?.id;
  return id ? Number(run("UPDATE outbox SET status='cancelled', error='cancelled' WHERE status='queued' AND person_id = ?", id).changes) : 0;
}

export function outboxStatus(campaign?: string): any {
  const where = campaign ? "WHERE campaign = ?" : "";
  const args = campaign ? [campaign] : [];
  const counts = Object.fromEntries(all(`SELECT status, COUNT(*) n FROM outbox ${where} GROUP BY status`, ...args).map((r) => [r.status, r.n]));
  const next = all(`SELECT o.id, o.to_email, o.step, o.send_at, o.mailbox, o.subject FROM outbox o ${where ? "WHERE o.campaign = ? AND" : "WHERE"} o.status = 'queued' ORDER BY o.send_at LIMIT 10`, ...args);
  const failed = all(`SELECT id, to_email, step, error FROM outbox ${where ? "WHERE campaign = ? AND" : "WHERE"} status = 'failed' ORDER BY id DESC LIMIT 10`, ...args);
  const today = new Date().toISOString().slice(0, 10);
  const boxes = mailboxes().map((m) => ({
    address: m.address,
    kind: m.kind,
    sent_today: get("SELECT COUNT(*) n FROM outbox WHERE mailbox = ? AND status = 'sent' AND substr(sent_at,1,10) = ?", m.address, today).n,
    daily_cap: m.daily_cap,
    error: get("SELECT error FROM mailboxes WHERE address = ?", m.address)?.error ?? null,
  }));
  const replies = get("SELECT COUNT(*) n FROM replies WHERE handled = 0").n;
  return { counts, next, failed, mailboxes: boxes, unhandled_replies: replies, sender_running: senderRunning() };
}

// ---- the sender ----

const GAP_MS = 2 * 60_000;

function senderRunning(): boolean {
  return Date.now() - Number(getKey("sender_beat") ?? 0) < 3 * 60_000;
}

/** Sends what is due: one email per mailbox per tick, 2+ minutes apart, inside caps and working hours. */
export async function sendDue(now = new Date(), f: typeof fetch = fetch): Promise<number> {
  setKey("sender_beat", String(Date.now()));
  const today = now.toISOString().slice(0, 10);
  let sent = 0;
  for (const m of mailboxes()) {
    const last = Number(getKey(`last_sent:${m.address}`) ?? 0);
    if (now.getTime() - last < GAP_MS) continue;
    if (get("SELECT COUNT(*) n FROM outbox WHERE mailbox = ? AND status = 'sent' AND substr(sent_at,1,10) = ?", m.address, today).n >= m.daily_cap) continue;
    const due = get(
      `SELECT o.*, p.status AS person_status, p.timezone, p.email_status FROM outbox o JOIN people p ON p.id = o.person_id
       WHERE o.mailbox = ? AND o.status = 'queued' AND o.send_at <= ? ORDER BY o.send_at LIMIT 1`,
      m.address, now.toISOString(),
    );
    if (!due) continue;
    if (["replied", "opted_out", "bounced", "booked", "do_not_contact"].includes(due.person_status)) {
      run("UPDATE outbox SET status = 'cancelled', error = ? WHERE person_id = ? AND status = 'queued'", `person ${due.person_status}`, due.person_id);
      continue;
    }
    const tz = validTz(due.timezone) ?? defaultTz();
    const win = nextWindow(now, tz);
    if (win.getTime() > now.getTime()) {
      // outside their working hours: a few minutes into the next window
      run("UPDATE outbox SET send_at = ? WHERE id = ?", new Date(win.getTime() + Math.floor(Math.random() * 45) * 60_000).toISOString(), due.id);
      continue;
    }
    // edited since it was checked (or queued before checks were stored): check the copy again
    if (textHash(due.subject ?? "", due.body ?? "") !== due.checked_hash) {
      const c = preSendCheck({ to: due.to_email, subject: due.subject ?? "", body: due.body ?? "", step: due.step, email_status: due.email_status, allow_catch_all: true });
      if (!c.ok) {
        run("UPDATE outbox SET status = 'failed', error = ? WHERE id = ?", `changed after the check: ${c.problems.join("; ")}`, due.id);
        continue;
      }
      run("UPDATE outbox SET checked_hash = ? WHERE id = ?", textHash(due.subject ?? "", due.body ?? ""), due.id);
    }
    // claim it, so a second sender (xr and Claude Desktop both open) can't send it too
    if (Number(run("UPDATE outbox SET status = 'sending' WHERE id = ? AND status = 'queued'", due.id).changes) !== 1) continue;
    const first = due.first_id ? get("SELECT message_id FROM outbox WHERE id = ?", due.first_id) : null;
    const thread = due.first_id ? all("SELECT message_id FROM outbox WHERE (id = ? OR first_id = ?) AND message_id IS NOT NULL AND status = 'sent' ORDER BY step", due.first_id, due.first_id).map((r) => r.message_id) : [];
    try {
      const id = await sendMail(m, { to: due.to_email, subject: due.subject, text: due.body, inReplyTo: thread[thread.length - 1] ?? first?.message_id ?? null, references: thread }, f);
      run("UPDATE outbox SET status = 'sent', sent_at = ?, message_id = ? WHERE id = ?", new Date().toISOString(), id, due.id);
      run("UPDATE people SET status = CASE WHEN status IN ('new','queued') THEN 'contacted' ELSE status END, updated_at = datetime('now') WHERE id = ?", due.person_id);
      setKey(`last_sent:${m.address}`, String(Date.now()));
      sent++;
    } catch (e: any) {
      const msg = String(e?.response || e?.message || e).slice(0, 300);
      run("UPDATE outbox SET status = 'failed', error = ? WHERE id = ?", msg, due.id);
      run("UPDATE mailboxes SET error = ? WHERE address = ?", msg, m.address);
    }
  }
  return sent;
}

// ---- replies ----

const OPT_OUT = /\b(unsubscribe|remove me|take me off|opt[- ]?out|stop (emailing|contacting|sending)|do not (contact|email)|don'?t (contact|email) me)\b/i;

/** Classifies and stores incoming mail; a real reply stops that person's queued emails. */
export function recordIncoming(m: Mailbox, msgs: Incoming[], sentTo: Map<string, number>): { replies: number; bounces: number } {
  let replies = 0;
  let bounces = 0;
  for (const x of msgs) {
    if (get("SELECT 1 FROM replies WHERE message_id = ?", x.message_id)) continue;
    let personId = sentTo.get(x.from);
    let kind = "reply";
    if (/mailer-daemon|postmaster/i.test(x.from)) {
      const hit = [...sentTo.keys()].find((addr) => x.text.toLowerCase().includes(addr));
      if (!hit) continue;
      personId = sentTo.get(hit);
      kind = "bounce";
    } else if (x.auto) kind = "auto_reply";
    else if (OPT_OUT.test(x.text)) kind = "opt_out";
    if (!personId) continue;
    const text = kind === "bounce" ? x.text.slice(0, 1500) : stripQuoted(x.text);
    run("INSERT OR IGNORE INTO replies (person_id, mailbox, from_email, subject, text, message_id, kind, received_at, handled) VALUES (?,?,?,?,?,?,?,?,?)",
      personId, m.address, x.from, x.subject, text, x.message_id, kind, x.date.toISOString(), kind === "auto_reply" ? 1 : 0);
    if (kind === "auto_reply") continue;
    const status = kind === "bounce" ? "bounced" : kind === "opt_out" ? "opted_out" : "replied";
    run("UPDATE people SET status = ?, email_status = CASE WHEN ? = 'bounced' THEN 'invalid' ELSE email_status END, updated_at = datetime('now') WHERE id = ?", status, status, personId);
    run("UPDATE outbox SET status = 'cancelled', error = ? WHERE person_id = ? AND status = 'queued'", `person ${status}`, personId);
    if (kind === "bounce") bounces++;
    else replies++;
  }
  return { replies, bounces };
}

/** Reads each mailbox for answers from the people emailed from it. */
export async function checkReplies(f: typeof fetch = fetch): Promise<{ replies: number; bounces: number; errors: string[] }> {
  const total = { replies: 0, bounces: 0, errors: [] as string[] };
  for (const m of mailboxes()) {
    const sent = all("SELECT DISTINCT to_email, person_id, MIN(sent_at) first FROM outbox WHERE mailbox = ? AND status = 'sent' GROUP BY to_email", m.address);
    if (!sent.length) continue;
    const since = new Date(Math.max(Date.parse(get("SELECT checked_at FROM mailboxes WHERE address = ?", m.address)?.checked_at ?? 0) - 86_400_000, Date.parse(sent.map((s) => s.first).sort()[0]) - 86_400_000));
    try {
      const msgs = await readInbox(m, since, new Set(sent.map((s) => s.to_email)), f);
      const r = recordIncoming(m, msgs, new Map(sent.map((s) => [s.to_email, s.person_id])));
      total.replies += r.replies;
      total.bounces += r.bounces;
      run("UPDATE mailboxes SET checked_at = ?, error = NULL WHERE address = ?", new Date().toISOString(), m.address);
    } catch (e: any) {
      const msg = `couldn't read the inbox: ${e?.responseText || e?.message || e}`;
      run("UPDATE mailboxes SET error = ? WHERE address = ?", msg, m.address);
      total.errors.push(`${m.address}: ${msg}`);
    }
  }
  return total;
}

export function listReplies(a: { all?: boolean; limit?: number }): any[] {
  return all(
    `SELECT r.id, r.kind, r.from_email, r.subject, r.text, r.received_at, r.handled, r.mailbox, p.id AS person_id, p.name, p.title, p.domain
     FROM replies r LEFT JOIN people p ON p.id = r.person_id ${a.all ? "" : "WHERE r.handled = 0 AND r.kind != 'auto_reply'"} ORDER BY r.received_at DESC LIMIT ?`,
    Math.min(a.limit ?? 50, 500),
  );
}

/** Answers a reply now, in the same thread, from the mailbox it came to. */
export async function answerReply(a: { reply_id: number; body: string }, f: typeof fetch = fetch): Promise<string> {
  const r = get("SELECT * FROM replies WHERE id = ?", a.reply_id);
  if (!r) return `No reply ${a.reply_id}.`;
  const m = mailbox(r.mailbox);
  if (!m) return `The mailbox ${r.mailbox} is no longer connected.`;
  const ph = a.body.match(PLACEHOLDER) ?? a.body.match(NAME_LEFT);
  if (ph) return `Not sent: unfilled placeholder "${ph[0]}".`;
  const subject = r.subject?.match(/^re:/i) ? r.subject : `Re: ${r.subject ?? ""}`;
  const id = await sendMail(m, { to: r.from_email, subject, text: a.body, inReplyTo: r.message_id, references: [r.message_id] }, f);
  run("INSERT INTO outbox (person_id, mailbox, to_email, subject, body, campaign, step, send_at, status, sent_at, message_id) VALUES (?,?,?,?,?,'reply',0,?,'sent',?,?)",
    r.person_id, m.address, r.from_email, subject, a.body, new Date().toISOString(), new Date().toISOString(), id);
  run("UPDATE replies SET handled = 1 WHERE id = ?", r.id);
  return `Sent to ${r.from_email}.`;
}

// ---- the loop ----

let timer: NodeJS.Timeout | undefined;

/** Sends and reads in the background while this process lives (xr, xr mcp, xr worker). */
export function startSender(log: (line: string) => void = () => {}): void {
  if (timer || process.env.XR_NO_SENDER) return;
  let ticks = 0;
  const tick = async () => {
    try {
      if (!get("SELECT 1 FROM mailboxes LIMIT 1")) return;
      const n = await sendDue();
      if (n) log(`sent ${n}`);
      if (ticks++ % 10 === 0) {
        const r = await checkReplies();
        if (r.replies || r.bounces) log(`${r.replies} new replies, ${r.bounces} bounces`);
      }
    } catch (e: any) {
      log(`sender: ${e?.message || e}`);
    }
  };
  timer = setInterval(tick, 30_000);
  timer.unref();
  void tick();
}
