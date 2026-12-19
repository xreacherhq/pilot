import { callXreacher, signedIn } from "./account.js";
import { getKey } from "./db.js";

/** Web search and page reading for the free toolkit (from this computer, no account). */

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36";

export type Fetch = typeof fetch;

export async function getText(url: string, f: Fetch = fetch, timeoutMs = 15_000): Promise<{ ok: boolean; status: number; body: string; type: string; url: string }> {
  const res = await f(url, { redirect: "follow", signal: AbortSignal.timeout(timeoutMs), headers: { "User-Agent": UA, "Accept-Language": "en" } });
  return { ok: res.ok, status: res.status, body: await res.text(), type: res.headers.get("content-type") || "", url: res.url || url };
}

export async function getJson(url: string, f: Fetch = fetch, init: RequestInit = {}): Promise<any> {
  const res = await f(url, { ...init, signal: AbortSignal.timeout(20_000), headers: { "User-Agent": UA, Accept: "application/json", ...(init.headers as any) } });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}: ${text.slice(0, 200)}`);
  return JSON.parse(text);
}

export type Result = { title: string; url: string; snippet: string };

const decode = (s: string) =>
  s
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, " ")
    .replace(/\s+/g, " ")
    .trim();

/** DuckDuckGo's HTML page, read into results. */
export function parseDdg(html: string): Result[] {
  const out: Result[] = [];
  const blocks = html.split(/<div class="result results_links/).slice(1);
  for (const b of blocks) {
    const a = b.match(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/);
    if (!a) continue;
    let url = a[1].replace(/&amp;/g, "&");
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) url = decodeURIComponent(uddg[1]);
    if (url.startsWith("//")) url = `https:${url}`;
    if (/duckduckgo\.com\/y\.js/.test(url)) continue; // ads
    const snip = b.match(/class="result__snippet"[^>]*>([\s\S]*?)<\/a>/);
    out.push({ title: decode(a[2]), url, snippet: snip ? decode(snip[1]) : "" });
  }
  return out;
}

/**
 * Search the web: Brave or Serper with a key (set_key), else DuckDuckGo's free HTML page.
 * Operators like site: and quotes work on all three.
 */
export async function webSearch(query: string, count = 10, f: Fetch = fetch): Promise<Result[]> {
  const n = Math.max(1, Math.min(20, count));
  const brave = getKey("brave_api_key");
  if (brave) {
    const j = await getJson(`https://api.search.brave.com/res/v1/web/search?q=${encodeURIComponent(query)}&count=${n}`, f, { headers: { "X-Subscription-Token": brave } });
    return (j.web?.results ?? []).map((r: any) => ({ title: decode(r.title || ""), url: r.url, snippet: decode(r.description || "") }));
  }
  const serper = getKey("serper_api_key");
  if (serper) {
    const j = await getJson("https://google.serper.dev/search", f, {
      method: "POST",
      headers: { "X-API-KEY": serper, "Content-Type": "application/json" },
      body: JSON.stringify({ q: query, num: n }),
    });
    return (j.organic ?? []).map((r: any) => ({ title: r.title || "", url: r.link, snippet: r.snippet || "" }));
  }
  // Signed in: Xreacher's own search (its proxies and engines), the steadiest free option.
  if (signedIn()) {
    try {
      const text = await callXreacher("web_search", { query }, f);
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed.results ?? parsed.data ?? [];
      if (Array.isArray(list)) return list.slice(0, n).map((r: any) => ({ title: r.title ?? "", url: r.url ?? "", snippet: r.snippet ?? "" }));
    } catch {
      // fall back to searching from this computer
    }
  }
  for (const page of [
    () => f("https://html.duckduckgo.com/html/", { method: "POST", signal: AbortSignal.timeout(15_000), headers: { "User-Agent": UA, "Content-Type": "application/x-www-form-urlencoded" }, body: `q=${encodeURIComponent(query)}` }),
    () => f(`https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(query)}`, { signal: AbortSignal.timeout(15_000), headers: { "User-Agent": UA } }),
  ]) {
    try {
      const res = await page();
      const html = await res.text();
      const results = res.status === 200 ? (html.includes("result__a") ? parseDdg(html) : parseDdgLite(html)) : [];
      if (results.length || (res.status === 200 && /No results|No more results/i.test(html))) return results.slice(0, n);
    } catch {
      // next
    }
  }
  throw new Error("Web search is being limited from this computer right now. Options: run `xr login` (free account: searches go through Xreacher), or add a free search key with set_key brave_api_key (api.search.brave.com) or serper_api_key (serper.dev, 2,500 free). Or wait a few minutes.");
}

/** DuckDuckGo Lite's table of results. */
export function parseDdgLite(html: string): Result[] {
  const out: Result[] = [];
  const links = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g)];
  const snippets = [...html.matchAll(/<td class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)].map((m) => decode(m[1]));
  links.forEach((m, i) => {
    let url = m[1].replace(/&amp;/g, "&");
    const uddg = url.match(/[?&]uddg=([^&]+)/);
    if (uddg) url = decodeURIComponent(uddg[1]);
    if (url.startsWith("//")) url = `https:${url}`;
    if (!/duckduckgo\.com\/y\.js/.test(url)) out.push({ title: decode(m[2]), url, snippet: snippets[i] ?? "" });
  });
  return out;
}

export const hostOf = (url: string): string => {
  try {
    return new URL(/^https?:/i.test(url) ? url : `https://${url}`).hostname.replace(/^www\./, "").toLowerCase();
  } catch {
    return "";
  }
};

/** Sites that are platforms, not a company's own: never a company domain. */
export const PLATFORMS =
  /(^|\.)(linkedin|x|twitter|facebook|instagram|youtube|tiktok|reddit|medium|github|wikipedia|crunchbase|yelp|glassdoor|indeed|google|apple|amazon|bloomberg|forbes|techcrunch|ycombinator|producthunt|pinterest|quora|tripadvisor|angel|wellfound|zoominfo|apollo|rocketreach|lusha|clutch|g2|capterra|trustpilot|yellowpages|bbb|mapquest|duckduckgo|bing|substack|notion|wix|squarespace|godaddy|shopify|greenhouse|lever|ashbyhq|workable)\.(com|co|org|io|net|site)$/;

const MAX_CHARS = 40_000;

/** A page as text: scripts, styles and tags out, whitespace folded. */
export function pageText(body: string, contentType: string): string {
  if (!/html/i.test(contentType)) return body.slice(0, MAX_CHARS);
  return body
    .replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_CHARS);
}

export async function webFetch(url: string, fetchImpl: typeof fetch = fetch): Promise<string> {
  if (!/^https?:\/\//i.test(url)) throw new Error("Only http(s) links can be fetched.");
  const res = await fetchImpl(url, {
    redirect: "follow",
    signal: AbortSignal.timeout(20_000),
    headers: { "User-Agent": "xreacher-pilot-cli" },
  });
  const text = pageText(await res.text(), res.headers.get("content-type") || "");
  return res.ok ? text : `HTTP ${res.status}\n${text}`;
}

