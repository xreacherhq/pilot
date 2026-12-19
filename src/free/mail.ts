import { resolveMx } from "node:dns/promises";

import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import nodemailer from "nodemailer";

import { all, get, getKey, json, run, setKey } from "./db.js";

/**
 * The user's own mailboxes: Gmail / Google Workspace and most hosts over SMTP + IMAP with an
 * app password, Microsoft 365 / Outlook through Microsoft Graph with the user's own Azure app.
 */

type SmtpConfig = { smtp_host: string; smtp_port: number; imap_host: string; imap_port: number; user: string; password: string };
type GraphConfig = { client_id: string; tenant: string; refresh_token: string; access_token?: string; expires_at?: number };
export type Mailbox = { address: string; kind: "smtp" | "graph"; config: SmtpConfig | GraphConfig; daily_cap: number; from_name: string | null };

const PRESETS: [RegExp, Omit<SmtpConfig, "user" | "password">][] = [
  [/google\.com|googlemail\.com/i, { smtp_host: "smtp.gmail.com", smtp_port: 465, imap_host: "imap.gmail.com", imap_port: 993 }],
  [/zoho\./i, { smtp_host: "smtp.zoho.com", smtp_port: 465, imap_host: "imap.zoho.com", imap_port: 993 }],
  [/messagingengine\.com|fastmail/i, { smtp_host: "smtp.fastmail.com", smtp_port: 465, imap_host: "imap.fastmail.com", imap_port: 993 }],
  [/yahoodns|yahoo\./i, { smtp_host: "smtp.mail.yahoo.com", smtp_port: 465, imap_host: "imap.mail.yahoo.com", imap_port: 993 }],
  [/icloud\.com|me\.com/i, { smtp_host: "smtp.mail.me.com", smtp_port: 587, imap_host: "imap.mail.me.com", imap_port: 993 }],
  [/hostinger/i, { smtp_host: "smtp.hostinger.com", smtp_port: 465, imap_host: "imap.hostinger.com", imap_port: 993 }],
  [/titan\.email/i, { smtp_host: "smtp.titan.email", smtp_port: 465, imap_host: "imap.titan.email", imap_port: 993 }],
  [/secureserver\.net/i, { smtp_host: "smtpout.secureserver.net", smtp_port: 465, imap_host: "imap.secureserver.net", imap_port: 993 }],
  [/privateemail\.com/i, { smtp_host: "mail.privateemail.com", smtp_port: 465, imap_host: "mail.privateemail.com", imap_port: 993 }],
];

/** Mail servers for an address, from its MX records. "microsoft" means: connect it with connect_microsoft. */
export async function detectServers(address: string): Promise<Omit<SmtpConfig, "user" | "password"> | "microsoft" | null> {
  const domain = address.split("@")[1]?.toLowerCase() ?? "";
  if (/^(gmail|googlemail)\.com$/.test(domain)) return PRESETS[0][1];
  if (/^(outlook|hotmail|live|msn)\.com$/.test(domain)) return "microsoft";
  let mx = "";
  try {
    mx = (await resolveMx(domain)).map((m) => m.exchange).join(" ");
  } catch {
    return null;
  }
  if (/outlook\.com|protection\.outlook/i.test(mx)) return "microsoft";
  return PRESETS.find(([re]) => re.test(mx) || re.test(domain))?.[1] ?? null;
}

function transport(c: SmtpConfig) {
  return nodemailer.createTransport({ host: c.smtp_host, port: c.smtp_port, secure: c.smtp_port === 465, auth: { user: c.user, pass: c.password } });
}

function imap(c: SmtpConfig) {
  return new ImapFlow({ host: c.imap_host, port: c.imap_port, secure: c.imap_port === 993, auth: { user: c.user, pass: c.password }, logger: false });
}

/** Connects an SMTP + IMAP mailbox after checking that both logins work. */
export async function addMailbox(a: {
  address: string;
  password: string;
  from_name?: string;
  daily_cap?: number;
  user?: string;
  smtp_host?: string;
  smtp_port?: number;
  imap_host?: string;
  imap_port?: number;
}): Promise<string> {
  const address = a.address.trim().toLowerCase();
  const found = a.smtp_host ? null : await detectServers(address);
  if (found === "microsoft") return "This is a Microsoft 365 / Outlook mailbox: those take no passwords. Use connect_microsoft instead.";
  const servers = a.smtp_host
    ? { smtp_host: a.smtp_host, smtp_port: a.smtp_port ?? 465, imap_host: a.imap_host ?? a.smtp_host.replace(/^smtp/, "imap"), imap_port: a.imap_port ?? 993 }
    : found;
  if (!servers) return `Couldn't tell ${address}'s mail servers. Ask the user for the SMTP and IMAP host (their host's help pages list them) and pass smtp_host / imap_host.`;
  const config: SmtpConfig = { ...servers, user: a.user ?? address, password: a.password.replace(/\s+/g, "") };
  try {
    await transport(config).verify();
  } catch (e: any) {
    const gmail = /gmail/.test(config.smtp_host);
    return `The SMTP login to ${config.smtp_host} failed: ${e?.response || e?.message}.${gmail ? " Gmail and Google Workspace need an app password (myaccount.google.com/apppasswords, needs 2-step verification), not the normal password." : ""}`;
  }
  const client = imap(config);
  try {
    await client.connect();
    await client.logout();
  } catch (e: any) {
    return `Sending works, but the IMAP login to ${config.imap_host} failed (${e?.responseText || e?.message}), so replies can't be read. Fix that before sending: Pilot stops follow-ups when someone replies.`;
  }
  saveMailbox({ address, kind: "smtp", config, daily_cap: a.daily_cap ?? 30, from_name: a.from_name ?? null });
  return `Connected ${address} (sends up to ${a.daily_cap ?? 30} a day; change with daily_cap).`;
}

function saveMailbox(m: Mailbox): void {
  run(
    `INSERT INTO mailboxes (address, kind, config, daily_cap, from_name) VALUES (?,?,?,?,?)
     ON CONFLICT(address) DO UPDATE SET kind=excluded.kind, config=excluded.config, daily_cap=excluded.daily_cap, from_name=excluded.from_name, error=NULL`,
    m.address, m.kind, JSON.stringify(m.config), m.daily_cap, m.from_name,
  );
}

export function mailboxes(): Mailbox[] {
  return all("SELECT * FROM mailboxes").map((r) => ({ ...r, config: json(r.config, {}) }));
}

export function mailbox(address: string): Mailbox | undefined {
  const r = get("SELECT * FROM mailboxes WHERE address = ?", address.toLowerCase());
  return r ? { ...r, config: json(r.config, {}) } : undefined;
}

export function updateMailbox(address: string, u: { daily_cap?: number; from_name?: string; remove?: boolean }): string {
  const m = mailbox(address);
  if (!m) return `No mailbox ${address}.`;
  if (u.remove) {
    run("DELETE FROM mailboxes WHERE address = ?", m.address);
    run("UPDATE outbox SET status = 'cancelled', error = 'mailbox removed' WHERE mailbox = ? AND status = 'queued'", m.address);
    return `Removed ${m.address}; its queued emails were cancelled.`;
  }
  run("UPDATE mailboxes SET daily_cap = COALESCE(?, daily_cap), from_name = COALESCE(?, from_name) WHERE address = ?", u.daily_cap ?? null, u.from_name ?? null, m.address);
  return `Updated ${m.address}.`;
}

// ---- Microsoft 365 (Graph, device code with the user's own Azure app) ----

const GRAPH_SCOPES = "offline_access https://graph.microsoft.com/Mail.Send https://graph.microsoft.com/Mail.Read https://graph.microsoft.com/User.Read";

/** Step 1: a code for the user to enter at microsoft.com/devicelogin. Step 2 (finish): waits for it, then saves the mailbox. */
export async function connectMicrosoft(a: { address: string; client_id?: string; tenant?: string; finish?: boolean; daily_cap?: number; from_name?: string }, f: typeof fetch = fetch): Promise<string> {
  const address = a.address.trim().toLowerCase();
  const client_id = a.client_id || getKey("ms_client_id");
  const tenant = a.tenant || getKey("ms_tenant") || "organizations";
  if (!client_id)
    return "Microsoft needs an app of the user's own (free, 5 minutes): portal.azure.com → App registrations → New registration (any name, 'Accounts in any organizational directory and personal Microsoft accounts'), then Authentication → Allow public client flows: Yes, and API permissions → Microsoft Graph → Delegated: Mail.Send, Mail.Read, User.Read, offline_access. Then call connect_microsoft again with client_id = its Application (client) ID.";
  setKey("ms_client_id", client_id);
  const base = `https://login.microsoftonline.com/${tenant}/oauth2/v2.0`;
  if (!a.finish) {
    const res = await f(`${base}/devicecode`, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id, scope: GRAPH_SCOPES }) });
    const j: any = await res.json();
    if (!res.ok) return `Microsoft refused: ${j.error_description || j.error}`;
    setKey(`ms_device:${address}`, JSON.stringify({ device_code: j.device_code, interval: j.interval ?? 5, expires: Date.now() + (j.expires_in ?? 900) * 1000, tenant }));
    return `Tell the user: open ${j.verification_uri} and enter the code ${j.user_code}, signing in as ${address}. When they're done, call connect_microsoft again with finish: true.`;
  }
  const pending = json<any>(getKey(`ms_device:${address}`), null);
  if (!pending) return "No sign-in is waiting: call connect_microsoft without finish first.";
  while (Date.now() < pending.expires) {
    const res = await f(`https://login.microsoftonline.com/${pending.tenant}/oauth2/v2.0/token`, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:device_code", client_id, device_code: pending.device_code }),
    });
    const j: any = await res.json();
    if (res.ok) {
      setKey(`ms_device:${address}`, null);
      const config: GraphConfig = { client_id, tenant: pending.tenant, refresh_token: j.refresh_token, access_token: j.access_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
      saveMailbox({ address, kind: "graph", config, daily_cap: a.daily_cap ?? 30, from_name: a.from_name ?? null });
      return `Connected ${address} through Microsoft 365.`;
    }
    if (j.error !== "authorization_pending" && j.error !== "slow_down") return `Microsoft sign-in failed: ${j.error_description || j.error}`;
    await new Promise((r) => setTimeout(r, (pending.interval + (j.error === "slow_down" ? 5 : 0)) * 1000));
  }
  return "The code expired before the sign-in finished: start again.";
}

async function graphToken(m: Mailbox, f: typeof fetch): Promise<string> {
  const c = m.config as GraphConfig;
  if (c.access_token && (c.expires_at ?? 0) > Date.now()) return c.access_token;
  const res = await f(`https://login.microsoftonline.com/${c.tenant}/oauth2/v2.0/token`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "refresh_token", client_id: c.client_id, refresh_token: c.refresh_token, scope: GRAPH_SCOPES }),
  });
  const j: any = await res.json();
  if (!res.ok) throw new Error(`Microsoft sign-in expired (${j.error_description || j.error}): run connect_microsoft again.`);
  const config = { ...c, access_token: j.access_token, refresh_token: j.refresh_token || c.refresh_token, expires_at: Date.now() + (j.expires_in - 60) * 1000 };
  run("UPDATE mailboxes SET config = ? WHERE address = ?", JSON.stringify(config), m.address);
  return j.access_token;
}

// ---- sending and reading ----

export type Outgoing = { to: string; subject: string; text: string; inReplyTo?: string | null; references?: string[] };

/** Sends one email; the Message-ID back (null on Graph, which doesn't say). */
export async function sendMail(m: Mailbox, e: Outgoing, f: typeof fetch = fetch): Promise<string | null> {
  if (m.kind === "graph") {
    const token = await graphToken(m, f);
    const res = await f("https://graph.microsoft.com/v1.0/me/sendMail", {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ message: { subject: e.subject, body: { contentType: "Text", content: e.text }, toRecipients: [{ emailAddress: { address: e.to } }] }, saveToSentItems: true }),
    });
    if (!res.ok) throw new Error(`Microsoft refused the email: HTTP ${res.status} ${(await res.text()).slice(0, 200)}`);
    return null;
  }
  const c = m.config as SmtpConfig;
  const info = await transport(c).sendMail({
    from: m.from_name ? { name: m.from_name, address: m.address } : m.address,
    to: e.to,
    subject: e.subject,
    text: e.text,
    ...(e.inReplyTo ? { inReplyTo: e.inReplyTo, references: e.references?.length ? e.references : [e.inReplyTo] } : {}),
  });
  return info.messageId ?? null;
}

export type Incoming = { from: string; subject: string; text: string; message_id: string; date: Date; auto: boolean; to?: string };

/** The reply without the quoted email under it. */
export function stripQuoted(text: string): string {
  const lines = text.replace(/\r/g, "").split("\n");
  const out: string[] = [];
  for (const line of lines) {
    if (/^\s*>/.test(line)) continue;
    if (/^On .+wrote:\s*$/i.test(line) || /^-{2,}\s*Original Message/i.test(line) || /^From:\s.+/i.test(line) || /^Le .+a écrit\s*:/i.test(line) || /^Am .+schrieb/i.test(line)) break;
    out.push(line);
  }
  return out.join("\n").trim().slice(0, 4000);
}

/** Messages that came in since `since` from the given addresses (and bounce notices). */
export async function readInbox(m: Mailbox, since: Date, from: Set<string>, f: typeof fetch = fetch): Promise<Incoming[]> {
  const wanted = (addr: string) => from.has(addr.toLowerCase()) || /mailer-daemon|postmaster/i.test(addr);
  if (m.kind === "graph") {
    const token = await graphToken(m, f);
    const url = `https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages?$filter=receivedDateTime ge ${since.toISOString()}&$select=from,subject,body,internetMessageId,receivedDateTime&$top=100&$orderby=receivedDateTime desc`;
    const res = await f(url, { headers: { Authorization: `Bearer ${token}`, Prefer: 'outlook.body-content-type="text"' } });
    if (!res.ok) throw new Error(`Couldn't read ${m.address}: HTTP ${res.status}`);
    const j: any = await res.json();
    return (j.value ?? [])
      .filter((x: any) => wanted(x.from?.emailAddress?.address ?? ""))
      .map((x: any) => ({
        from: String(x.from.emailAddress.address).toLowerCase(),
        subject: x.subject ?? "",
        text: x.body?.content ?? "",
        message_id: x.internetMessageId ?? x.id,
        date: new Date(x.receivedDateTime),
        auto: /automatic reply|auto.?reply|out of (the )?office/i.test(x.subject ?? ""),
      }));
  }
  const client = imap(m.config as SmtpConfig);
  await client.connect();
  const out: Incoming[] = [];
  try {
    const lock = await client.getMailboxLock("INBOX");
    try {
      const uids = (await client.search({ since }, { uid: true })) || [];
      if (uids.length) {
        const hits: { uid: number; addr: string }[] = [];
        // no other IMAP command may run inside a fetch loop (imapflow deadlocks), so collect first
        for await (const msg of client.fetch(uids.slice(-300), { envelope: true, uid: true }, { uid: true })) {
          const addr = msg.envelope?.from?.[0]?.address ?? "";
          if (wanted(addr)) hits.push({ uid: msg.uid, addr });
        }
        for (const { uid, addr } of hits) {
          const full = await client.fetchOne(String(uid), { source: true }, { uid: true });
          if (!full || !full.source) continue;
          const parsed = await simpleParser(full.source);
          const auto = !!parsed.headers.get("auto-submitted") && String(parsed.headers.get("auto-submitted")) !== "no" || /automatic reply|auto.?reply|out of (the )?office/i.test(parsed.subject ?? "");
          out.push({
            from: addr.toLowerCase(),
            subject: parsed.subject ?? "",
            text: parsed.text ?? "",
            message_id: parsed.messageId ?? `${m.address}:${uid}`,
            date: parsed.date ?? new Date(),
            auto,
          });
        }
      }
    } finally {
      lock.release();
    }
  } finally {
    await client.logout().catch(() => {});
  }
  return out;
}
