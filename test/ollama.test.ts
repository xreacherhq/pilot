import { describe, expect, it } from "vitest";

import { ollamaExtension, ollamaModels, ollamaUrl } from "../src/cli/ollama.js";

describe("Ollama", () => {
  it("reads OLLAMA_HOST with or without a scheme", () => {
    const was = process.env.OLLAMA_HOST;
    process.env.OLLAMA_HOST = "10.0.0.2:11434";
    expect(ollamaUrl()).toBe("http://10.0.0.2:11434");
    process.env.OLLAMA_HOST = "https://box:1/";
    expect(ollamaUrl()).toBe("https://box:1");
    delete process.env.OLLAMA_HOST;
    expect(ollamaUrl()).toBe("http://127.0.0.1:11434");
    if (was !== undefined) process.env.OLLAMA_HOST = was;
  });

  it("lists pulled models, none when Ollama is off", async () => {
    const on = (async () => Response.json({ models: [{ name: "qwen3:8b" }, { name: "llama3.3" }] })) as any;
    expect(await ollamaModels("http://x", on)).toEqual(["qwen3:8b", "llama3.3"]);
    const off = (async () => { throw new Error("ECONNREFUSED"); }) as any;
    expect(await ollamaModels("http://x", off)).toEqual([]);
  });

  it("registers the provider only when there are models", async () => {
    const seen: any[] = [];
    const pi = { registerProvider: (name: string, config: any) => seen.push([name, config]) } as any;
    await ollamaExtension((async () => Response.json({ models: [] })) as any)(pi);
    expect(seen).toEqual([]);
    await ollamaExtension((async () => Response.json({ models: [{ name: "qwen3:8b" }] })) as any)(pi);
    expect(seen[0][0]).toBe("ollama");
    expect(seen[0][1].baseUrl).toMatch(/\/v1$/);
    expect(seen[0][1].models.map((m: any) => m.id)).toEqual(["qwen3:8b"]);
  });
});
