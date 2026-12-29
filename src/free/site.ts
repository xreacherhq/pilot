import { addFacts, type Fact, get, json, run, today } from "./db.js";
import { type Fetch, getJson, getText, hostOf, pageText } from "./web.js";

/**
 * Reads a company's own website (no model): who they are, contact details, people pages,
 * and buying signals from the HTML. Saves it on the company.
 */

/**
 * Tools a site really runs: [name, hosts or code seen in its script/link/iframe/form tags and inline scripts, known markup].
 * A name only written in the page text is a mention (a blog post on "HubSpot alternatives"), never a use.
 */
const TECH: [string, RegExp, RegExp?][] = [
  ["Shopify", /cdn\.shopify\.com|\.myshopify\.com|Shopify\.theme/i],
  ["WordPress", /\/wp-content\/|\/wp-includes\//i, /<meta[^>]+generator[^>]+WordPress/i],
  ["Webflow", /website-files\.com|webflow\.(com|io)\/(js|css)/i, /data-wf-(site|page)=/i],
  ["Wix", /static\.wixstatic\.com|static\.parastorage\.com/i, /<meta[^>]+generator[^>]+Wix/i],
  ["Squarespace", /(static1|assets)\.squarespace\.com/i],
  ["Framer", /framerusercontent\.com|framer\.com\/m\//i, /<meta[^>]+generator[^>]+Framer/i],
  ["HubSpot", /js\.hs-scripts\.com|js\.hs-analytics\.net|js\.hsforms\.net|js\.hs-banner\.com|js\.hscollectedforms\.net|js\.hubspot\.com/i],
  ["Salesforce/Pardot", /pi\.pardot\.com|go\.pardot\.com|piAId\s*=/i],
  ["Marketo", /munchkin\.marketo\.net|\.mktoweb\.com|\.marketo\.com\/js\//i],
  ["Intercom", /widget\.intercom\.io|js\.intercomcdn\.com/i],
  ["Drift", /js\.driftt\.com/i],
  ["Zendesk", /static\.zdassets\.com|\.zendesk\.com\/embeddable/i],
  ["Crisp", /client\.crisp\.chat/i],
  ["Stripe", /js\.stripe\.com/i],
  ["Segment", /cdn\.segment\.(com|io)/i],
  ["Google Analytics", /googletagmanager\.com\/gtag|google-analytics\.com\/(analytics|ga)\.js|gtag\(/i],
  ["Google Tag Manager", /googletagmanager\.com\/(gtm\.js|ns\.html)/i],
  ["Hotjar", /static\.hotjar\.com/i],
  ["Klaviyo", /static\.klaviyo\.com|klaviyo\.com\/(onsite|media)/i],
  ["Mailchimp", /chimpstatic\.com|list-manage\.com/i],
  ["React/Next.js", /\/_next\/static\/|__NEXT_DATA__/i],
];

/** The page's code, not its words: script/link/iframe/form addresses plus inline scripts. */
function codeIn(html: string): string {
  const urls = [...html.matchAll(/<(?:script|link|iframe|form)\b[^>]*?\b(?:src|href|action)\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1]);
  const inline = [...html.matchAll(/<script\b[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  return [...urls, ...inline].join("\n");
}

/** Tools the site runs (uses) and tools it only names in its text (mentions). */
export function techIn(html: string): { uses: string[]; mentions: string[] } {
  const code = codeIn(html);
  const uses = TECH.filter(([, host, tag]) => host.test(code) || !!tag?.test(html)).map(([n]) => n);
  const text = pageText(html, "text/html");
  const mentions = TECH.filter(([n]) => !uses.includes(n) && n !== "React/Next.js")
    // case-sensitive: "Segment" or "Drift" the product, not "market segment" or "drift"
    .filter(([n]) => n.split("/").some((w) => new RegExp(`\\b${w.replace(/\s+/g, "\\s*")}\\b`).test(text)))
    .map(([n]) => n);
  return { uses, mentions };
}

const BOOKING = /calendly\.com\/|cal\.com\/|iclosed\.io|savvycal\.com|acuityscheduling|squareup\.com\/appointments|booksy|fresha\.com|vagaro|zocdoc|opentable|resy\.com|setmore|simplybook|youcanbook\.me|hubspot\.com\/meetings|tidycal/i;
const ATS = /(?:boards|job-boards)\.greenhouse\.io\/([a-z0-9_-]+)|jobs\.lever\.co\/([a-z0-9_-]+)|jobs\.ashbyhq\.com\/([a-z0-9_.-]+)|apply\.workable\.com\/([a-z0-9_-]+)/i;
const PEOPLE_PAGE = /\b(about|team|our-team|people|leadership|founders?|company|who-we-are|our-story|management|staff|impressum|imprint)\b/i;
const CONTACT_PAGE = /\b(contact|kontakt|get-in-touch|book|demo)\b/i;
const CAREERS_PAGE = /\b(careers?|jobs|join-us|hiring|work-with-us)\b/i;

export type Signals = Record<string, string | number | boolean | string[]>;

export function emailsIn(text: string, domain?: string): string[] {
  const found = new Set<string>();
  for (const m of text.matchAll(/[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/gi)) {
    const e = m[0].toLowerCase().replace(/^(mailto:|u003e)/, "");
    if (/\.(png|jpe?g|gif|webp|svg|css|js)$/.test(e) || /sentry|wixpress|example\.|domain\.com|@2x|godaddy/.test(e)) continue;
    if (domain && !e.endsWith(`@${domain}`) && !e.endsWith(`.${domain}`)) continue;
    found.add(e);
  }
  return [...found];
}

export function linksIn(html: string, base: string): string[] {
  const out = new Set<string>();
  for (const m of html.matchAll(/href\s*=\s*["']([^"'#]+)["']/gi)) {
    try {
      out.add(new URL(m[1].trim(), base).href);
    } catch {
      // not a link
    }
  }
  return [...out];
}

export function socialsIn(links: string[]): Record<string, string[]> {
  const pick = (re: RegExp) => [...new Set(links.filter((l) => re.test(l)).map((l) => l.replace(/[?#].*$/, "").replace(/\/$/, "")))].slice(0, 10);
  return {
    linkedin_company: pick(/linkedin\.com\/company\//i),
    linkedin_people: pick(/linkedin\.com\/in\//i),
    x: pick(/(?:twitter|x)\.com\/(?!share|intent|home|search|hashtag|i\/)[A-Za-z0-9_]{2,15}\/?$/i),
    instagram: pick(/instagram\.com\/[A-Za-z0-9_.]+\/?$/i),
    facebook: pick(/facebook\.com\/(?!sharer)[^/]+\/?$/i),
    youtube: pick(/youtube\.com\/(@|c\/|channel\/)/i),
  };
}

/** Buying signals in a page's HTML (no model). */
export function signalsIn(html: string, links: string[]): Signals {
  const s: Signals = {};
  const tech = techIn(html);
  if (tech.uses.length) s.tech_uses = tech.uses;
  if (tech.mentions.length) s.tech_mentions = tech.mentions;
  const booking = links.find((l) => BOOKING.test(l)) ?? html.match(BOOKING)?.[0];
  s.online_booking = !!booking;
  if (booking) s.booking_tool = hostOf(booking) || booking;
  s.meta_pixel = /connect\.facebook\.net\/[^"']*fbevents|fbq\(/i.test(html);
  s.google_ads_tag = /AW-\d{6,}|googleadservices\.com/i.test(html);
  s.linkedin_insight = /snap\.licdn\.com|_linkedin_partner_id/i.test(html);
  const ats = links.map((l) => l.match(ATS)).find(Boolean) ?? html.match(ATS);
  if (ats) s.ats = ats[0];
  s.contact_form = /<form[\s\S]{0,4000}?(type=["']email|name=["'][^"']*(email|message)|<textarea)/i.test(html);
  const years = [...html.matchAll(/(?:©|&copy;|copyright)\s*(?:\d{4}\s*[-–]\s*)?(\d{4})/gi)].map((m) => Number(m[1]));
  if (years.length) s.copyright_year = Math.max(...years);
  return s;
}

/** Open roles from the company's job board (Greenhouse, Lever, Ashby), when it has one. */
export async function openRoles(ats: string, f: Fetch = fetch): Promise<{ count: number; titles: string[] } | null> {
  const m = ats.match(ATS);
  if (!m) return null;
  try {
    if (m[1]) {
      const j = await getJson(`https://boards-api.greenhouse.io/v1/boards/${m[1]}/jobs`, f);
      return { count: j.jobs?.length ?? 0, titles: (j.jobs ?? []).map((x: any) => x.title) };
    }
    if (m[2]) {
      const j = await getJson(`https://api.lever.co/v0/postings/${m[2]}?mode=json`, f);
      return { count: j.length ?? 0, titles: j.map((x: any) => x.text) };
    }
    if (m[3]) {
      const j = await getJson(`https://api.ashbyhq.com/posting-api/job-board/${m[3]}`, f);
      return { count: j.jobs?.length ?? 0, titles: (j.jobs ?? []).map((x: any) => x.title) };
    }
  } catch {
    // no public board
  }
  return null;
}

export type Research = {
  domain: string;
  name: string;
  description: string;
  emails: string[];
  phones: string[];
  socials: Record<string, string[]>;
  signals: Signals;
  pages: { url: string; kind: string; text: string }[];
  /** The signals as dated facts with the page they came from (also saved on the company). */
  facts: Fact[];
};

/** Reads the home page and up to `maxPages` of its about/team/contact/careers pages. */
export async function researchCompany(input: string, f: Fetch = fetch, maxPages = 4): Promise<Research> {
  const domain = hostOf(input);
  if (!domain) throw new Error(`Not a website: ${input}`);
  let home;
  try {
    home = await getText(`https://${domain}`, f);
  } catch {
    home = await getText(`http://${domain}`, f);
  }
  if (!home.ok && !home.body) throw new Error(`${domain} answered HTTP ${home.status}.`);
  const html = home.body;
  const links = linksIn(html, home.url);
  const own = links.filter((l) => hostOf(l).endsWith(domain));
  const pick = (re: RegExp) => own.filter((l) => re.test(new URL(l).pathname)).slice(0, 2);
  const extra = [...new Set([...pick(PEOPLE_PAGE), ...pick(CONTACT_PAGE), ...pick(CAREERS_PAGE)])].slice(0, maxPages);
  const pages = [{ url: home.url, kind: "home", text: pageText(html, home.type).slice(0, 3000) }];
  let allHtml = html;
  let allLinks = links;
  for (const url of extra) {
    try {
      const p = await getText(url, f);
      if (!p.ok) continue;
      allHtml += p.body;
      allLinks = allLinks.concat(linksIn(p.body, p.url));
      const path = new URL(url).pathname;
      const kind = PEOPLE_PAGE.test(path) ? "people" : CONTACT_PAGE.test(path) ? "contact" : "careers";
      pages.push({ url: p.url, kind, text: pageText(p.body, p.type).slice(0, kind === "people" ? 6000 : 2500) });
    } catch {
      // one page down is fine
    }
  }
  const title = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i)?.[1]?.replace(/\s+/g, " ").trim() ?? domain;
  const description = html.match(/<meta[^>]+name=["']description["'][^>]+content=["']([^"']*)/i)?.[1] ?? html.match(/<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']*)/i)?.[1] ?? "";
  const siteName = html.match(/<meta[^>]+property=["']og:site_name["'][^>]+content=["']([^"']*)/i)?.[1];
  const signals = signalsIn(allHtml, allLinks);
  if (typeof signals.ats === "string") {
    const roles = await openRoles(signals.ats, f);
    if (roles) {
      signals.open_roles = roles.count;
      signals.role_titles = roles.titles.slice(0, 15);
    }
  } else if (pages.some((p) => p.kind === "careers")) signals.careers_page = true;
  const r: Research = {
    domain,
    name: siteName || title.split(/\s[|\-–—:]\s/)[0].trim(),
    description: description.slice(0, 300),
    emails: emailsIn(allHtml + allLinks.join(" "), domain).slice(0, 20),
    phones: [...new Set(allLinks.filter((l) => l.startsWith("tel:")).map((l) => decodeURIComponent(l.slice(4)).trim()))].slice(0, 5),
    socials: socialsIn(allLinks),
    signals,
    pages,
    facts: [],
  };
  // The signals as facts an email can cite: what, the page it was seen on, today's date.
  const seen = today();
  const fact = (text: string, kind: string, url = home.url) => r.facts.push({ fact: text, source_url: url, seen_at: seen, kind });
  if (r.description) fact(`About: ${r.description}`, "about");
  if (typeof signals.open_roles === "number") fact(`${signals.open_roles} open roles on their job board${Array.isArray(signals.role_titles) && signals.role_titles.length ? `: ${signals.role_titles.slice(0, 5).join(", ")}` : ""}`, "hiring", `https://${signals.ats}`);
  else if (signals.careers_page) fact("Has a careers page", "hiring", pages.find((p) => p.kind === "careers")?.url);
  if (Array.isArray(signals.tech_uses) && signals.tech_uses.length) fact(`Their site uses ${signals.tech_uses.join(", ")}`, "tech");
  if (signals.meta_pixel) fact("Runs the Meta pixel on their site (they pay for ads)", "ads");
  if (signals.google_ads_tag) fact("Has a Google Ads tag on their site (they pay for ads)", "ads");
  fact(signals.online_booking ? `Takes bookings online (${signals.booking_tool})` : "No online booking on their site", "booking");
  if (typeof signals.copyright_year === "number") fact(`Copyright year on the site: ${signals.copyright_year}`, "site");
  saveCompany({ domain, name: r.name, website: `https://${domain}`, emails: r.emails, socials: r.socials, signals, phone: r.phones[0] });
  addFacts("companies", domain, r.facts);
  return r;
}

export function saveCompany(c: {
  domain: string;
  name?: string;
  website?: string;
  source?: string;
  location?: string;
  phone?: string;
  emails?: string[];
  socials?: Record<string, string[]>;
  signals?: Signals;
  notes?: string;
}): void {
  const old = get("SELECT * FROM companies WHERE domain = ?", c.domain);
  const merged = {
    name: c.name ?? old?.name ?? null,
    website: c.website ?? old?.website ?? null,
    source: old?.source ?? c.source ?? null,
    location: c.location ?? old?.location ?? null,
    phone: c.phone ?? old?.phone ?? null,
    emails: JSON.stringify([...new Set([...json<string[]>(old?.emails, []), ...(c.emails ?? [])])]),
    socials: JSON.stringify({ ...json(old?.socials, {}), ...(c.socials ?? {}) }),
    signals: JSON.stringify({ ...json(old?.signals, {}), ...(c.signals ?? {}) }),
    notes: c.notes ?? old?.notes ?? null,
  };
  run(
    `INSERT INTO companies (domain, name, website, source, location, phone, emails, socials, signals, notes) VALUES (?,?,?,?,?,?,?,?,?,?)
     ON CONFLICT(domain) DO UPDATE SET name=excluded.name, website=excluded.website, source=excluded.source, location=excluded.location,
       phone=excluded.phone, emails=excluded.emails, socials=excluded.socials, signals=excluded.signals, notes=excluded.notes, updated_at=datetime('now')`,
    c.domain, merged.name, merged.website, merged.source, merged.location, merged.phone, merged.emails, merged.socials, merged.signals, merged.notes,
  );
}
