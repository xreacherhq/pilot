import { chmodSync, closeSync, existsSync, mkdirSync, openSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { configDir } from "../cli/auth.js";

/**
 * Pilot's free toolkit keeps everything in one SQLite file on this computer
 * (~/.xreacher/pilot.db): companies, people, the outbox, replies, mailboxes and
 * keys. xr, Claude Code, Codex and Claude Desktop all share it.
 */

const SCHEMA = `
CREATE TABLE IF NOT EXISTS companies (
  domain TEXT PRIMARY KEY, name TEXT, website TEXT, source TEXT, location TEXT, phone TEXT,
  emails TEXT, socials TEXT, signals TEXT, notes TEXT, facts TEXT,
  created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS people (
  id INTEGER PRIMARY KEY, domain TEXT, name TEXT, title TEXT, email TEXT UNIQUE, email_status TEXT,
  linkedin TEXT, x TEXT, timezone TEXT, status TEXT DEFAULT 'new', source TEXT, notes TEXT, list TEXT, facts TEXT,
  created_at TEXT DEFAULT (datetime('now')), updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS people_domain ON people(domain);
CREATE INDEX IF NOT EXISTS people_list ON people(list);
CREATE TABLE IF NOT EXISTS outbox (
  id INTEGER PRIMARY KEY, person_id INTEGER, mailbox TEXT, to_email TEXT, subject TEXT, body TEXT,
  campaign TEXT, step INTEGER DEFAULT 1, first_id INTEGER, send_at TEXT, status TEXT DEFAULT 'queued',
  message_id TEXT, error TEXT, sent_at TEXT, created_at TEXT DEFAULT (datetime('now')),
  checked_hash TEXT, facts TEXT
);
CREATE INDEX IF NOT EXISTS outbox_due ON outbox(status, send_at);
CREATE TABLE IF NOT EXISTS replies (
  id INTEGER PRIMARY KEY, person_id INTEGER, mailbox TEXT, from_email TEXT, subject TEXT, text TEXT,
  message_id TEXT UNIQUE, kind TEXT, received_at TEXT, handled INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS mailboxes (
  address TEXT PRIMARY KEY, kind TEXT, config TEXT, daily_cap INTEGER DEFAULT 30, from_name TEXT,
  checked_at TEXT, error TEXT
);
CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT);
`;

let db: DatabaseSync | undefined;

/** node:sqlite, loaded on first use and without Node's "experimental" warning on the user's screen. */
function sqlite(): typeof import("node:sqlite") {
  const emit = process.emitWarning;
  process.emitWarning = ((warning: any, ...rest: any[]) => {
    if (String(warning?.message ?? warning).includes("SQLite")) return;
    return (emit as any).call(process, warning, ...rest);
  }) as typeof process.emitWarning;
  try {
    return process.getBuiltinModule("node:sqlite") as typeof import("node:sqlite");
  } finally {
    process.emitWarning = emit;
  }
}

export function openDb(file = join(configDir(), "pilot.db")): DatabaseSync {
  if (db) return db;
  if (file !== ":memory:") {
    mkdirSync(configDir(), { recursive: true, mode: 0o700 });
    // Created owner-only first: SQLite gives its -wal and -shm files the database's mode.
    if (!existsSync(file)) closeSync(openSync(file, "a", 0o600));
  }
  db = new (sqlite().DatabaseSync)(file);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;");
  db.exec(SCHEMA);
  // columns added after the first release
  const added: Record<string, string[]> = { outbox: ["checked_hash", "facts"], people: ["facts"], companies: ["facts"] };
  for (const [table, names] of Object.entries(added)) {
    const cols = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as any[]).map((c) => c.name));
    for (const c of names) if (!cols.has(c)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${c} TEXT`);
  }
  if (file !== ":memory:") {
    try {
      for (const f of [file, `${file}-wal`, `${file}-shm`]) if (existsSync(f)) chmodSync(f, 0o600); // mailbox passwords and keys live here
    } catch {
      // Windows
    }
  }
  return db;
}

/** Tests: a fresh database (":memory:" by default). */
export function resetDb(file = ":memory:"): DatabaseSync {
  db?.close();
  db = undefined;
  return openDb(file);
}

export const all = (sql: string, ...params: any[]): any[] => openDb().prepare(sql).all(...params) as any[];
export const get = (sql: string, ...params: any[]): any => openDb().prepare(sql).get(...params);
export const run = (sql: string, ...params: any[]) => openDb().prepare(sql).run(...params);

export function getKey(key: string): string | undefined {
  return process.env[key.toUpperCase()] || get("SELECT value FROM kv WHERE key = ?", key)?.value || undefined;
}

export function setKey(key: string, value: string | null): void {
  if (value === null || value === "") run("DELETE FROM kv WHERE key = ?", key);
  else run("INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value", key, value);
}

/** A JSON column, read back. */
export const json = <T>(text: string | null | undefined, fallback: T): T => {
  try {
    return text ? JSON.parse(text) : fallback;
  } catch {
    return fallback;
  }
};

/** Something true about a lead or a company, where it was seen and when (YYYY-MM-DD). */
export type Fact = { fact: string; source_url: string | null; seen_at: string; kind: string };

export const today = () => new Date().toISOString().slice(0, 10);

// Any date the agent passes, as YYYY-MM-DD (dates compare as text); unreadable or missing = today.
const isoDay = (d: unknown) => {
  const t = Date.parse(String(d ?? ""));
  return Number.isNaN(t) ? today() : new Date(t).toISOString().slice(0, 10);
};

/** Adds facts to a person (by id) or a company (by domain); the same fact seen again keeps its newest date. Newest 30 kept. */
export function addFacts(table: "people" | "companies", key: string | number, facts: Partial<Fact>[]): void {
  const keyCol = table === "people" ? "id" : "domain";
  const row = get(`SELECT facts FROM ${table} WHERE ${keyCol} = ?`, key);
  if (!row || !facts.length) return;
  const byText = new Map(json<Fact[]>(row.facts, []).map((f) => [f.fact.toLowerCase(), f]));
  for (const f of facts) {
    const text = String(f.fact ?? "").trim().slice(0, 300);
    if (!text) continue;
    const next: Fact = { fact: text, source_url: f.source_url || null, seen_at: isoDay(f.seen_at), kind: f.kind || "note" };
    const old = byText.get(text.toLowerCase());
    const newer = !old || next.seen_at >= old.seen_at ? next : old;
    byText.set(text.toLowerCase(), { ...newer, source_url: newer.source_url ?? next.source_url ?? old?.source_url ?? null });
  }
  const kept = [...byText.values()].sort((a, b) => b.seen_at.localeCompare(a.seen_at)).slice(0, 30);
  run(`UPDATE ${table} SET facts = ? WHERE ${keyCol} = ?`, JSON.stringify(kept), key);
}
