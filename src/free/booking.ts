import { getKey, run } from "./db.js";
import { getText } from "./web.js";

/**
 * Booking calls on the user's own calendar: iClosed, Cal.com or Calendly through their API key
 * (set_key booking_link + booking_api_key), or free times read from a calendar's private ICS
 * address (Google Calendar "Secret address in iCal format", Outlook "Publish calendar").
 */

const LINKS: [string, RegExp][] = [
  ["iclosed", /^https?:\/\/app\.iclosed\.io\/e\/([^/?#]+)\/([^/?#]+)/i],
  ["calcom", /^https?:\/\/(?:app\.)?cal\.com\/([^/?#]+)\/([^/?#]+)/i],
  ["calendly", /^https?:\/\/(?:www\.)?calendly\.com\/([^/?#]+)\/([^/?#]+)/i],
];

export const providerOf = (link: string) => LINKS.find(([, re]) => re.test(link.trim()))?.[0] ?? null;

type Booker = { link: string; key: string; provider: string; user: string; event: string };

function booker(): Booker | null {
  const link = getKey("booking_link")?.trim().replace(/\/$/, "");
  const key = getKey("booking_api_key")?.trim();
  if (!link || !key) return null;
  for (const [provider, re] of LINKS) {
    const m = link.match(re);
    if (m) return { link, key, provider, user: m[1], event: m[2] };
  }
  return null;
}

async function call(b: Booker, method: string, url: string, body?: unknown, headers: Record<string, string> = {}, f: typeof fetch = fetch): Promise<any> {
  const res = await f(url, {
    method,
    signal: AbortSignal.timeout(20_000),
    headers: { Authorization: `Bearer ${b.key}`, "Content-Type": "application/json", ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const text = await res.text();
  if (!res.ok) {
    let msg = "";
    try {
      const j = JSON.parse(text);
      msg = j.message || j.title || j.error?.message || "";
    } catch {
      msg = text.slice(0, 200);
    }
    throw new Error(`${b.provider} ${res.status}: ${msg}`);
  }
  return text ? JSON.parse(text) : {};
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

/** Free starts (UTC) in the next `days` days. */
export async function freeTimes(days = 7, f: typeof fetch = fetch): Promise<{ source: string; times: string[] }> {
  const b = booker();
  const now = new Date();
  const end = new Date(now.getTime() + Math.min(days, 14) * 86_400_000);
  if (b?.provider === "calcom") {
    const q = new URLSearchParams({ eventTypeSlug: b.event, username: b.user, start: now.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), timeZone: "UTC" });
    const j = await call(b, "GET", `https://api.cal.com/v2/slots?${q}`, undefined, { "cal-api-version": "2024-09-04" }, f);
    const times = Object.values(j.data ?? {}).flatMap((slots: any) => (slots ?? []).map((s: any) => (typeof s === "string" ? s : s.start)));
    return { source: "cal.com", times: times.filter(Boolean).slice(0, 60) };
  }
  if (b?.provider === "calendly") {
    const et = await calendlyType(b, f);
    const start = new Date(now.getTime() + 60_000);
    const stop = new Date(Math.min(end.getTime(), start.getTime() + 7 * 86_400_000 - 60_000));
    const q = new URLSearchParams({ event_type: et.uri, start_time: iso(start), end_time: iso(stop) });
    const j = await call(b, "GET", `https://api.calendly.com/event_type_available_times?${q}`, undefined, {}, f);
    return { source: "calendly", times: (j.collection ?? []).filter((s: any) => s.status !== "unavailable").map((s: any) => s.start_time).slice(0, 60) };
  }
  if (b?.provider === "iclosed") {
    const j = await call(b, "POST", "https://public.api.iclosed.io/v1/events/eventDates", { linkPrefix: `${b.user}/${b.event}`, timeZone: "UTC", currentDate: now.toISOString().slice(0, 10) }, {}, f);
    const out: string[] = [];
    for (const [day, times] of Object.entries(j.data?.availabilities ?? {})) for (const t of (times as string[]) ?? []) out.push(`${day}T${t}:00Z`);
    return { source: "iclosed", times: out.sort().slice(0, 60) };
  }
  const ics = getKey("calendar_ics_url");
  if (ics) return { source: "calendar (ICS)", times: (await icsFreeTimes(ics, days, Number(getKey("meeting_minutes") ?? 30), f)).slice(0, 60) };
  throw new Error("No calendar connected. Either set_key booking_link (an iClosed, Cal.com or Calendly link) + booking_api_key, or set_key calendar_ics_url (Google Calendar: Settings → the calendar → 'Secret address in iCal format'; Outlook: Settings → Shared calendars → Publish).");
}

async function calendlyType(b: Booker, f: typeof fetch): Promise<any> {
  const me = await call(b, "GET", "https://api.calendly.com/users/me", undefined, {}, f);
  const types = await call(b, "GET", `https://api.calendly.com/event_types?user=${encodeURIComponent(me.resource.uri)}&count=100`, undefined, {}, f);
  const hit = (types.collection ?? []).find((t: any) => String(t.scheduling_url ?? "").replace(/\/$/, "").toLowerCase() === b.link.toLowerCase());
  if (!hit) throw new Error("calendly: no event type on this account has that booking link");
  return hit;
}

/** Books a call at `start` (ISO, UTC or with offset) for the lead. */
export async function bookCall(a: { start: string; name: string; email: string; timezone?: string; person_id?: number }, f: typeof fetch = fetch): Promise<string> {
  const b = booker();
  if (!b) return `No booking calendar connected: send them the link instead${getKey("booking_link") ? ` (${getKey("booking_link")})` : ""}, or set_key booking_link + booking_api_key (iClosed, Cal.com or Calendly).`;
  const start = new Date(a.start);
  if (Number.isNaN(start.getTime())) return `Not a time: ${a.start}`;
  const tz = a.timezone || "UTC";
  const [first, ...rest] = (a.name || "Guest").split(/\s+/);
  let ref = "";
  if (b.provider === "calcom") {
    const j = await call(b, "POST", "https://api.cal.com/v2/bookings", { eventTypeSlug: b.event, username: b.user, start: iso(start), attendee: { name: a.name || "Guest", email: a.email, timeZone: tz } }, { "cal-api-version": "2024-08-13" }, f);
    const d = Array.isArray(j.data) ? j.data[0] : j.data;
    ref = d?.uid ?? "";
  } else if (b.provider === "calendly") {
    const et = await calendlyType(b, f);
    const body: any = { event_type: et.uri, start_time: iso(start), invitee: { name: a.name || "Guest", email: a.email, timezone: tz } };
    const locs = et.locations ?? [];
    if (locs.length === 1 && !["ask_invitee", "outbound_call", "physical", "custom"].includes(locs[0].kind)) body.location = { kind: locs[0].kind };
    const j = await call(b, "POST", "https://api.calendly.com/invitees", body, {}, f);
    ref = j.resource?.event ?? "";
  } else {
    const j = await call(b, "POST", "https://public.api.iclosed.io/v1/eventCalls", { linkPrefix: `${b.user}/${b.event}`, dateTime: iso(start), timeZone: tz, email: a.email, firstName: first.slice(0, 25), lastName: rest.join(" ").slice(0, 25), secondaryQuestionsAnswer: [] }, {}, f);
    ref = String(j.data?.eventCall?.data?.id ?? "");
  }
  if (a.person_id) run("UPDATE people SET status = 'booked', notes = trim(COALESCE(notes,'') || ' booked ' || ?), updated_at = datetime('now') WHERE id = ?", iso(start), a.person_id);
  else run("UPDATE people SET status = 'booked', updated_at = datetime('now') WHERE email = ?", a.email.toLowerCase());
  return `Booked on ${b.provider} for ${iso(start)} (${a.email}${ref ? `, ref ${ref}` : ""}). Their invite comes from ${b.provider}.`;
}

// ---- ICS ----

type Busy = { start: number; end: number };

function icsDate(v: string, params: string): number {
  const m = v.match(/^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})(Z)?)?$/);
  if (!m) return NaN;
  const [, y, mo, d, h = "00", mi = "00", s = "00", z] = m;
  if (!m[4]) return Date.UTC(+y, +mo - 1, +d); // all-day
  if (z) return Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  const tz = params.match(/TZID=([^;:]+)/)?.[1];
  const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  if (!tz) return guess;
  try {
    // the zone's offset at that moment
    const asIfUtc = new Date(new Date(guess).toLocaleString("en-US", { timeZone: tz })).getTime();
    const local = new Date(new Date(guess).toLocaleString("en-US", { timeZone: "UTC" })).getTime();
    return guess - (asIfUtc - local);
  } catch {
    return guess;
  }
}

/** Busy blocks from an ICS feed (single events; weekly repeats expanded for the next weeks). */
export function parseIcs(text: string, until: number): Busy[] {
  const unfolded = text.replace(/\r?\n[ \t]/g, "");
  const out: Busy[] = [];
  for (const ev of unfolded.split("BEGIN:VEVENT").slice(1)) {
    const body = ev.split("END:VEVENT")[0];
    if (/^TRANSP:TRANSPARENT/m.test(body) || /^STATUS:CANCELLED/m.test(body)) continue;
    const s = body.match(/^DTSTART([^:]*):(.+)$/m);
    const e = body.match(/^DTEND([^:]*):(.+)$/m);
    if (!s) continue;
    const start = icsDate(s[2].trim(), s[1]);
    const end = e ? icsDate(e[2].trim(), e[1]) : start + 3_600_000;
    if (Number.isNaN(start) || Number.isNaN(end)) continue;
    const rule = body.match(/^RRULE:(.+)$/m)?.[1] ?? "";
    if (/FREQ=(WEEKLY|DAILY)/.test(rule)) {
      const step = /FREQ=DAILY/.test(rule) ? 86_400_000 : 7 * 86_400_000;
      const stop = rule.match(/UNTIL=(\d{8}(?:T\d{6}Z?)?)/)?.[1];
      const last = Math.min(until, stop ? icsDate(stop, "") : until);
      for (let t = start; t <= last; t += step) out.push({ start: t, end: t + (end - start) });
    } else out.push({ start, end });
  }
  return out;
}

export async function icsFreeTimes(url: string, days: number, minutes: number, f: typeof fetch = fetch): Promise<string[]> {
  const r = await getText(url.replace(/^webcal:/i, "https:"), f, 20_000);
  if (!r.ok || !/BEGIN:VCALENDAR/.test(r.body)) throw new Error(`The calendar address didn't give a calendar (HTTP ${r.status}).`);
  const now = Date.now();
  const until = now + days * 86_400_000;
  const busy = parseIcs(r.body, until).filter((b) => b.end > now && b.start < until);
  const tz = getKey("default_timezone") || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const out: string[] = [];
  const slot = minutes * 60_000;
  for (let t = Math.ceil((now + 2 * 3_600_000) / 1_800_000) * 1_800_000; t + slot <= until; t += 1_800_000) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: tz, hour12: false, weekday: "short", hour: "2-digit" }).formatToParts(new Date(t)).map((p) => [p.type, p.value]));
    const hour = Number(parts.hour) % 24;
    if (parts.weekday === "Sat" || parts.weekday === "Sun" || hour < 9 || hour >= 17) continue;
    if (busy.some((b) => b.start < t + slot && b.end > t)) continue;
    out.push(new Date(t).toISOString());
  }
  return out;
}
