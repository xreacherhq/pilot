import type { ExtensionAPI, ExtensionFactory } from "@earendil-works/pi-coding-agent";

/** Ollama on this computer (OLLAMA_HOST, else its default port). */
export const ollamaUrl = (): string => {
  const host = process.env.OLLAMA_HOST || "127.0.0.1:11434";
  return (/^https?:\/\//.test(host) ? host : `http://${host}`).replace(/\/+$/, "");
};

/** The models Ollama has pulled, or none when it isn't running (asked briefly, never waited on). */
export async function ollamaModels(url = ollamaUrl(), fetchImpl: typeof fetch = fetch): Promise<string[]> {
  try {
    const res = await fetchImpl(`${url}/api/tags`, { signal: AbortSignal.timeout(400) });
    if (!res.ok) return [];
    const body = (await res.json()) as { models?: { name?: string }[] };
    return (body.models ?? []).map((m) => m.name ?? "").filter(Boolean);
  } catch {
    return [];
  }
}

/** Logged out: Ollama's models in /model as "ollama", no models.json to write. */
export function ollamaExtension(fetchImpl: typeof fetch = fetch): ExtensionFactory {
  return async (pi: ExtensionAPI) => {
    const url = ollamaUrl();
    const ids = await ollamaModels(url, fetchImpl);
    if (!ids.length) return;
    pi.registerProvider("ollama", {
      baseUrl: `${url}/v1`,
      apiKey: "ollama",
      api: "openai-completions",
      models: ids.map((id) => ({
        id,
        name: id,
        reasoning: false,
        input: ["text"],
        cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        contextWindow: 32768,
        maxTokens: 8192,
      })),
    } as any);
  };
}
