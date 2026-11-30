/**
 * AliasMode, the anti-detect browser, on this computer: its local API on
 * 127.0.0.1:50400 (AdsPower-compatible routes). Two ops only:
 *   list_profiles  GET /api/v1/user/list?page=1&page_size=100
 *   open_profile   GET /api/v1/browser/start?user_id=<id>
 * Answers are { code: 0, msg, data }; code != 0 is a failure.
 */

export const ALIASMODE_URL = "http://127.0.0.1:50400";

export type AliasModeArgs = { op: "list_profiles" | "open_profile"; search?: string; profileId?: string };

export async function aliasmode(args: AliasModeArgs, fetchImpl: typeof fetch = fetch): Promise<string> {
  const get = async (path: string) => {
    let res: Response;
    try {
      res = await fetchImpl(`${ALIASMODE_URL}${path}`, { signal: AbortSignal.timeout(60_000) });
    } catch {
      throw new Error("AliasMode isn't running on this computer (nothing on 127.0.0.1:50400). Open the AliasMode app first.");
    }
    const body: any = await res.json().catch(() => null);
    if (!body || body.code !== 0) throw new Error(`AliasMode said: ${body?.msg || `HTTP ${res.status}`}`);
    return body.data;
  };

  if (args.op === "list_profiles") {
    const data = await get("/api/v1/user/list?page=1&page_size=100");
    const q = (args.search || "").toLowerCase();
    const rows = ((data?.list ?? []) as any[])
      .filter((r) => !q || String(r.name ?? "").toLowerCase().includes(q))
      .map((r) => ({ profileId: r.user_id, name: r.name, group: r.group_id, number: r.serial_number }));
    return JSON.stringify({ profiles: rows, count: rows.length });
  }
  if (args.op === "open_profile") {
    if (!args.profileId) throw new Error("open_profile needs a profileId (from list_profiles).");
    await get(`/api/v1/browser/start?user_id=${encodeURIComponent(args.profileId)}`);
    return JSON.stringify({ opened: args.profileId });
  }
  throw new Error(`Unknown op ${String((args as any).op)}: use list_profiles or open_profile.`);
}
