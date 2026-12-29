import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { configDir } from "../cli/auth.js";
import { saveCompany } from "./site.js";
import { type Fetch, getJson, getText, hostOf, PLATFORMS, webSearch } from "./web.js";

/** Free places to find companies: YC's directory, public job boards, OpenStreetMap, web search. */

export type Company = { name: string; domain?: string; website?: string; location?: string; about?: string; source: string; extra?: Record<string, unknown> };

async function cached(name: string, url: string, maxAgeMs: number, f: Fetch): Promise<any> {
  const dir = join(configDir(), "cache");
  const file = join(dir, name);
  if (existsSync(file) && Date.now() - statSync(file).mtimeMs < maxAgeMs) return JSON.parse(readFileSync(file, "utf8"));
  const data = await getJson(url, f);
  mkdirSync(dir, { recursive: true });
  writeFileSync(file, JSON.stringify(data));
  return data;
}

/** Y Combinator's company directory (the yc-oss mirror, refreshed daily). */
export async function ycCompanies(
  q: { query?: string; batch?: string; location?: string; hiring?: boolean; min_team?: number; max_team?: number; limit?: number },
  f: Fetch = fetch,
): Promise<Company[]> {
  const all: any[] = await cached("yc.json", "https://yc-oss.github.io/api/companies/all.json", 86_400_000, f);
  const words = (q.query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
  const hit = all.filter((c) => {
    if (c.status && c.status !== "Active") return false;
    if (q.batch && !String(c.batch ?? "").toLowerCase().includes(q.batch.toLowerCase())) return false;
    if (q.location && !String(c.all_locations ?? "").toLowerCase().includes(q.location.toLowerCase())) return false;
    if (q.hiring && !c.isHiring) return false;
    if (q.min_team && !(c.team_size >= q.min_team)) return false;
    if (q.max_team && !(c.team_size <= q.max_team)) return false;
    const text = [c.name, c.one_liner, c.long_description, c.industry, c.subindustry, ...(c.tags ?? []), ...(c.industries ?? [])].join(" ").toLowerCase();
    return words.every((w) => text.includes(w));
  });
  return hit.slice(0, q.limit ?? 50).map((c) => ({
    name: c.name,
    domain: hostOf(c.website || "") || undefined,
    website: c.website,
    location: c.all_locations,
    about: c.one_liner,
    source: "yc",
    extra: { batch: c.batch, team_size: c.team_size, hiring: !!c.isHiring, yc_url: c.url, industry: c.industry },
  }));
}

const BOARDS: [string, RegExp][] = [
  ["greenhouse", /(?:boards|job-boards)\.greenhouse\.io\/([a-z0-9_-]+)\/jobs\/\d+/i],
  ["lever", /jobs\.lever\.co\/([a-z0-9_-]+)\/[0-9a-f-]{20,}/i],
  ["ashby", /jobs\.ashbyhq\.com\/([a-z0-9_.-]+)\/[0-9a-f-]{20,}/i],
];

/** Companies hiring for a role right now, from public job boards (via web search). */
export async function hiringCompanies(q: { role: string; location?: string; limit?: number }, f: Fetch = fetch): Promise<Company[]> {
  const out = new Map<string, Company>();
  const sites = "(site:boards.greenhouse.io OR site:job-boards.greenhouse.io OR site:jobs.lever.co OR site:jobs.ashbyhq.com)";
  const results = await webSearch(`${sites} "${q.role}"${q.location ? ` ${q.location}` : ""}`, 20, f);
  for (const r of results) {
    for (const [board, re] of BOARDS) {
      const m = r.url.match(re);
      if (!m) continue;
      const slug = m[1].toLowerCase();
      const c = out.get(slug) ?? { name: slug, source: `jobs:${board}`, extra: { board, slug, jobs: [] as string[] } };
      (c.extra!.jobs as string[]).push(`${r.title} (${r.url})`);
      // "Job Application for SDR at Acme" / "Acme - SDR"
      const named = r.title.match(/ at ([^|–-]+)$/i)?.[1] ?? (board === "lever" || board === "ashby" ? r.title.split(/\s[-–|]\s/)[0] : undefined);
      if (named && c.name === slug) c.name = named.trim();
      out.set(slug, c);
    }
  }
  return [...out.values()].slice(0, q.limit ?? 30);
}

const OSM_UA = "xreacher-pilot/0.1 (+https://github.com/xreacherhq/pilot)";

/** Plain words to OpenStreetMap tags (or pass key=value yourself). */
const OSM_TAGS: Record<string, string> = {
  dentist: "amenity=dentist", dentists: "amenity=dentist", restaurant: "amenity=restaurant", restaurants: "amenity=restaurant", cafe: "amenity=cafe",
  coffee: "amenity=cafe", bar: "amenity=bar", clinic: "amenity=clinic", doctor: "amenity=doctors", doctors: "amenity=doctors", vet: "amenity=veterinary",
  pharmacy: "amenity=pharmacy", school: "amenity=school", kindergarten: "amenity=kindergarten", roofer: "craft=roofer", roofers: "craft=roofer",
  roofing: "craft=roofer", plumber: "craft=plumber", plumbers: "craft=plumber", electrician: "craft=electrician", electricians: "craft=electrician",
  hvac: "craft=hvac", carpenter: "craft=carpenter", painter: "craft=painter", builder: "craft=builder", lawyer: "office=lawyer", lawyers: "office=lawyer",
  "law firm": "office=lawyer", accountant: "office=accountant", accountants: "office=accountant", "real estate": "office=estate_agent",
  "estate agent": "office=estate_agent", insurance: "office=insurance", "it company": "office=it", agency: "office=advertising_agency",
  "marketing agency": "office=advertising_agency", architect: "office=architect", gym: "leisure=fitness_centre", gyms: "leisure=fitness_centre",
  salon: "shop=hairdresser", hairdresser: "shop=hairdresser", barber: "shop=hairdresser", beauty: "shop=beauty", spa: "leisure=spa",
  hotel: "tourism=hotel", hotels: "tourism=hotel", "car dealer": "shop=car", "car repair": "shop=car_repair", florist: "shop=florist",
  bakery: "shop=bakery", optician: "shop=optician", physiotherapist: "healthcare=physiotherapist", chiropractor: "healthcare=chiropractor",
  coworking: "amenity=coworking_space",
};

/** Local businesses from OpenStreetMap (free): those with their own website, and those with only a phone or a social page. */
export async function osmBusinesses(q: { category: string; area: string; limit?: number }, f: Fetch = fetch): Promise<Company[]> {
  const tag = q.category.includes("=") ? q.category : OSM_TAGS[q.category.toLowerCase().trim()];
  if (!tag) throw new Error(`OpenStreetMap has no category "${q.category}". Use one of: ${Object.keys(OSM_TAGS).join(", ")}; or an OSM tag like craft=roofer.`);
  // OpenStreetMap's servers ask every app to name itself.
  const places = await getJson(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q.area)}`, f, { headers: { "User-Agent": OSM_UA } });
  const place = places[0];
  if (!place) throw new Error(`OpenStreetMap doesn't know the place "${q.area}".`);
  const [s, n, w, e] = place.boundingbox.map(Number);
  const [k, v] = tag.split("=");
  const box = `(${s},${w},${n},${e})`;
  const has = ["website", "contact:website", "phone", "contact:phone"].map((t) => `nwr["${k}"="${v}"]["${t}"]${box};`).join("");
  const query = `[out:json][timeout:60];(${has});out center ${Math.min(q.limit ?? 100, 500)};`;
  const res = await f("https://overpass-api.de/api/interpreter", {
    method: "POST",
    signal: AbortSignal.timeout(90_000),
    headers: { "Content-Type": "application/x-www-form-urlencoded", "User-Agent": OSM_UA },
    body: `data=${encodeURIComponent(query)}`,
  });
  const text = await res.text();
  let j: any;
  try {
    j = JSON.parse(text);
  } catch {
    throw new Error(`OpenStreetMap's Overpass server refused the search (HTTP ${res.status}). Try again in a minute.`);
  }
  if (j.remark && !j.elements?.length) throw new Error(`OpenStreetMap: ${j.remark}`);
  return (j.elements ?? []).map((el: any) => {
    const t = el.tags ?? {};
    const addr = [t["addr:street"] && `${t["addr:street"]} ${t["addr:housenumber"] ?? ""}`.trim(), t["addr:city"]].filter(Boolean).join(", ");
    const site = t.website || t["contact:website"] || "";
    const host = hostOf(site);
    // A Facebook page or Linktree is not their own site: such places (and phone-only ones) are keyed by their OSM id.
    const own = !!host && !PLATFORMS.test(host);
    const phone = t.phone || t["contact:phone"];
    return {
      name: t.name ?? t.brand ?? "",
      domain: own ? host : `osm:${el.type}/${el.id}`,
      website: own ? site : undefined,
      location: addr || place.display_name,
      source: "osm",
      extra: { phone, email: t.email || t["contact:email"], opening_hours: t.opening_hours, osm: `${el.type}/${el.id}`, ...(own ? {} : { no_website: true, ...(host ? { social_page: site } : {}) }) },
    };
  }).filter((c: Company) => c.name && (c.website || c.extra?.phone || c.extra?.social_page));
}

/** A plain-words line on what OpenStreetMap gave back, so nobody mistakes it for every business in the area. */
export function osmCoverage(found: Company[], limit: number): string {
  const sites = found.filter((c) => c.website).length;
  const emails = found.filter((c) => c.extra?.email).length;
  const more = found.length >= limit ? ` There are probably more: ask with a higher limit (up to 500) or a smaller area.` : "";
  return (
    `OpenStreetMap: ${found.length} found, ${sites} with their own website, ${found.length - sites} with only a phone or a social page (saved as osm:<type>/<id>, call or visit those), ${emails} with an email.` +
    ` OpenStreetMap only has the places volunteers mapped, so many businesses are missing (trades and offices most of all).${more}`
  );
}

/** "Top 20 fintech startups", "list of ...", directories: pages that list companies rather than being one. */
const LIST_PAGE = /\b(top|best|leading|biggest|fastest[- ]growing|hottest|promising)\s+\d+\b|\b\d+\s+(top|best|leading|biggest|fastest[- ]growing|hottest|promising|startups|companies|agencies|firms)\b|\blist of\b|\bdirectory\b|\bstartups to watch\b|\bcompanies to watch\b/i;

export const isListPage = (r: { title: string; url: string }): boolean => LIST_PAGE.test(r.title) || /\/(top-\d+|best-\d+|\d+-best|\d+-top|directory|list-of)[^/]*/i.test(r.url);

const GENERIC_ANCHOR = /^(visit|website|site|homepage|learn more|read more|more|link|here|click here|official site|view|go|www|https?:)/i;

/** The companies a list or directory page links out to (their own sites, not the publisher's or platforms). */
export function companiesInList(html: string, pageUrl: string): Company[] {
  const page = hostOf(pageUrl);
  const out = new Map<string, Company>();
  for (const m of html.matchAll(/<a\b[^>]*?href\s*=\s*["'](https?:\/\/[^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi)) {
    const domain = hostOf(m[1]);
    if (!domain || PLATFORMS.test(domain) || domain === page || domain.endsWith(`.${page}`) || page.endsWith(`.${domain}`) || out.has(domain)) continue;
    const anchor = m[2].replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&#39;|&#x27;/g, "'").replace(/\s+/g, " ").trim();
    const name = anchor && anchor.length <= 60 && !GENERIC_ANCHOR.test(anchor) ? anchor : domain.split(".")[0].replace(/^./, (c) => c.toUpperCase());
    out.set(domain, { name, domain, website: `https://${domain}`, about: `Listed on ${pageUrl}`, source: `search:${pageUrl}` });
    if (out.size >= 100) break;
  }
  return [...out.values()];
}

/**
 * Company websites from a plain web search ("seed-stage fintech startups in Berlin"). Publishers and directories are
 * never saved as companies; list pages and directories in the results are read for the companies they link to.
 * Past 20 results it searches again without the sites it already has.
 */
export async function searchCompanies(q: { query: string; limit?: number }, f: Fetch = fetch): Promise<Company[]> {
  const limit = q.limit ?? 20;
  const seen = new Set<string>();
  const out: Company[] = [];
  const add = (c: Company) => {
    if (!c.domain || seen.has(c.domain)) return;
    seen.add(c.domain);
    out.push(c);
  };
  const looked = new Set<string>(); // list pages and platforms: left out of the next search
  const lists = new Set<string>();
  const asked = new Set<string>();
  let read = 0;
  // one search for the usual 20; more only when asked for more
  for (let round = 0; round < (limit > 20 ? 5 : 1) && out.length < limit; round++) {
    const skip = [...seen, ...looked].slice(0, 12).map((d) => ` -site:${d}`).join("");
    const query = round === 0 ? q.query : round === 1 ? `top ${q.query} list` : `${q.query}${skip}`;
    if (asked.has(query)) break; // same search again would give the same results
    asked.add(query);
    const results = await webSearch(query, 20, f);
    const before = out.length + lists.size;
    const fresh: string[] = [];
    for (const r of results) {
      const domain = hostOf(r.url);
      if (!domain) continue;
      if (isListPage(r)) {
        if (!lists.has(r.url)) fresh.push(r.url);
        lists.add(r.url);
        looked.add(domain);
      } else if (!PLATFORMS.test(domain)) add({ name: r.title.split(/\s[|\-–—:]\s/)[0].trim(), domain, website: `https://${domain}`, about: r.snippet, source: "search" });
      else looked.add(domain);
    }
    // read up to 3 list pages in all, in parallel; one down is fine
    const take = fresh.slice(0, Math.max(0, 3 - read));
    read += take.length;
    for (const p of await Promise.all(take.map((u) => getText(u, f).catch(() => null)))) if (p?.ok) for (const c of companiesInList(p.body, p.url)) add(c);
    if (out.length + lists.size === before) break; // this search found nothing new
  }
  return out.slice(0, limit);
}

export async function findCompanies(args: any, f: Fetch = fetch): Promise<{ saved: number; companies: Company[]; coverage?: string }> {
  const source = String(args?.source ?? "search");
  const companies =
    source === "yc" ? await ycCompanies(args, f)
    : source === "jobs" ? await hiringCompanies({ role: String(args?.role ?? args?.query ?? ""), location: args?.location, limit: args?.limit }, f)
    : source === "osm" ? await osmBusinesses({ category: String(args?.category ?? args?.query ?? ""), area: String(args?.area ?? args?.location ?? ""), limit: args?.limit }, f)
    : await searchCompanies({ query: String(args?.query ?? ""), limit: args?.limit }, f);
  let saved = 0;
  for (const c of companies) {
    if (!c.domain) continue;
    const social = c.extra?.social_page as string | undefined;
    saveCompany({
      domain: c.domain, name: c.name, website: c.website, source: c.source, location: c.location, phone: (c.extra?.phone as string) || undefined,
      emails: c.extra?.email ? [String(c.extra.email).toLowerCase()] : undefined, notes: c.about,
      socials: social ? { [hostOf(social).split(".").slice(-2)[0]]: [social] } : undefined,
      signals: c.extra?.no_website ? { no_website: true } : undefined,
    });
    saved++;
  }
  return source === "osm" ? { saved, companies, coverage: osmCoverage(companies, Math.min(args?.limit ?? 100, 500)) } : { saved, companies };
}
