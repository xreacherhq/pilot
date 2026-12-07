/**
 * The Pi engine set up for a server: one session per conversation, rebuilt
 * from stored entries for every turn, with nothing read from or written to
 * disk and none of Pi's desktop defaults (file and shell tools, cache-warm
 * requests in the background, telemetry headers, catalog refresh).
 *
 * This is the setup the Xreacher cloud runs Pilot on: it imports this file
 * from the package and plugs its own tools, prompt, storage and rules in.
 *
 * Pi is ESM-only and wants Node >= 22.19. A host that is CommonJS, or whose
 * web server runs an older Node and bundles its code, can still import this
 * file: Pi is loaded only here, on first use, with a real import() that a
 * bundler leaves alone.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import type * as PiCoding from "@earendil-works/pi-coding-agent";

export type Pi = typeof PiCoding;
export type PiSession = PiCoding.AgentSession;
export type PiEntry = PiCoding.SessionEntry;
export type PiTool = PiCoding.ToolDefinition;
export type PiExtension = PiCoding.ExtensionFactory;
export type PiEvent = PiCoding.AgentSessionEvent;
export type PiModel = NonNullable<PiSession["model"]>;
export type ThinkingLevel = PiSession["thinkingLevel"];

let loaded: Promise<Pi> | null = null;

/** Pi itself, loaded once per process. */
export function loadPi(): Promise<Pi> {
  if (!loaded) {
    // Read by Pi at call time: no attribution headers, no catalog refresh
    // and no version check over the network.
    process.env.PI_TELEMETRY = "0";
    process.env.PI_OFFLINE = "1";
    process.env.PI_SKIP_VERSION_CHECK = "1";
    // Prompt cache: Pi's default 5 minutes. PI_CACHE_RETENTION=long (1 hour)
    // is opt-in until measured: its writes cost 2x input instead of 1.25x.
    // The tools and the fixed part of the prompt are cached apart from the
    // workspace's live data (draft, list counts), which changes between turns.
    // A name built at run time: no bundler can follow it into Pi.
    const name = ["@earendil-works", "pi-coding-agent"].join("/");
    loaded = import(/* webpackIgnore: true */ name) as Promise<Pi>;
  }
  return loaded;
}

/** Pi's config folder: it must exist, and stays empty (keys live in memory). */
const AGENT_DIR = join(tmpdir(), "pilot-pi");
/** Sessions never touch the filesystem; Pi only needs a path to resolve against. */
const CWD = "/workspace";

let runtime: Promise<PiCoding.ModelRuntime> | null = null;

/** One model runtime per process, with the API keys from the environment. */
export function modelRuntime(): Promise<PiCoding.ModelRuntime> {
  runtime ??= (async () => {
    const pi = await loadPi();
    mkdirSync(AGENT_DIR, { recursive: true });
    const r = await pi.ModelRuntime.create({
      authPath: join(AGENT_DIR, "auth.json"),
      modelsPath: null,
      refreshOnCreate: false,
    });
    for (const [provider, env] of [
      ["anthropic", "ANTHROPIC_API_KEY"],
      ["openrouter", "OPENROUTER_API_KEY"],
    ] as const) {
      const key = process.env[env];
      if (key) await r.setRuntimeApiKey(provider, key);
    }
    return r;
  })();
  return runtime;
}

/**
 * A model from Pi's catalog, on the process-wide runtime. For OpenRouter:
 * `zdr` routes it to zero-data-retention endpoints only, and `ignore` names
 * upstreams it must never use. A rebuilt session forgets per-model overrides
 * like these, so every turn passes its model in. OpenRouter models keep their
 * short cache: "long" would add cache fields to their requests that most of
 * them don't need.
 */
export async function catalogModel(
  provider: string,
  id: string,
  { zdr = false, ignore }: { zdr?: boolean; ignore?: string[] } = {}
): Promise<PiModel | null> {
  const model = (await modelRuntime()).getModel(provider, id) as
    | PiModel
    | undefined;
  if (!model) return null;
  return provider === "openrouter"
    ? ({
        ...model,
        compat: {
          ...(model as any).compat,
          supportsLongCacheRetention: false,
          openRouterRouting: {
            ...(zdr ? { zdr: true } : {}),
            ...(ignore ? { ignore } : {}),
          },
        },
      } as PiModel)
    : model;
}

export type PiRuntime = PiCoding.ModelRuntime;
type RuntimeOptions = NonNullable<
  Parameters<typeof PiCoding.ModelRuntime.create>[0]
>;
/** Where a runtime keeps a provider's credential (Pi writes refreshed sign-in tokens back through it). */
export type PiCredentialStore = NonNullable<RuntimeOptions["credentials"]>;
export type PiCredential = Awaited<ReturnType<PiRuntime["login"]>>;
export type PiSignIn = Parameters<PiRuntime["login"]>[2];

/**
 * A workspace's own model is never called from the host's own address: every request
 * it causes goes out through the fetch it was given (a proxy), and there is no
 * way to build its runtime or start its sign-in without one.
 *
 * Model calls get that fetch as a request option, which Pi's adapters in
 * PROXIED_APIS take; the Codex adapter is also held to plain HTTP (its default
 * tries a WebSocket first, which no fetch carries). Pi's sign-in and
 * token-refresh code calls the global fetch and has no such option, so while
 * a call into an own runtime or a sign-in runs, and only then, the global
 * fetch resolves to that same proxy fetch.
 */
const egress = new AsyncLocalStorage<typeof fetch>();
let scopedFetch: typeof fetch | null = null;

/** Run `fn` with every fetch it starts going through `via`. */
function withEgress<T>(via: typeof fetch, fn: () => T): T {
  // Put (back) in front of whatever the global is now: a later patch of the
  // global would otherwise leave Pi's own fetch calls unrouted, unnoticed.
  if (globalThis.fetch !== scopedFetch) {
    const plain = globalThis.fetch;
    scopedFetch = ((input: any, init?: any) =>
      (egress.getStore() ?? plain)(input, init)) as typeof fetch;
    globalThis.fetch = scopedFetch;
  }
  return egress.run(via, fn);
}

/** The adapters shown (test/core-egress.test.ts) to send only through the fetch they are given. */
const PROXIED_APIS: ReadonlySet<string> = new Set([
  "anthropic-messages",
  "openai-completions",
  "openai-responses",
  "openai-codex-responses",
  "google-generative-ai",
  "mistral-conversations",
  "pi-messages",
]);
/** The runtime's calls that take request options as their third argument. */
const REQUESTS = new Set([
  "stream",
  "complete",
  "streamSimple",
  "completeSimple",
  "streamDeferred",
  "fetchDeferred",
  "cancelDeferred",
  "generateImages",
  "classify",
]);

/** `runtime` with every call into it sent out through `via`. */
function proxied(runtime: PiRuntime, via: typeof fetch): PiRuntime {
  return new Proxy(runtime, {
    get(target, prop) {
      const value = Reflect.get(target, prop, target);
      if (typeof value !== "function") return value;
      return (...args: any[]) => {
        if (REQUESTS.has(String(prop))) {
          if (!PROXIED_APIS.has(String(args[0]?.api)))
            throw new Error(
              `${args[0]?.provider ?? "This provider"} can't be reached through a proxy, so it is not used.`
            );
          args[2] = { ...(args[2] ?? {}), fetch: via, transport: "sse" };
        }
        return withEgress(via, () => value.apply(target, args));
      };
    },
  });
}

/** A provider of Pi's catalog that takes one API key, with its chat models. */
export type CatalogProvider = {
  id: string;
  name: string;
  models: { id: string; name: string; contextWindow: number }[];
};

/** Not offered with a key: they need more than one (cloud accounts), or a sign-in. */
const NOT_BY_KEY = new Set([
  "amazon-bedrock",
  "azure",
  "cloudflare-ai-gateway",
  "cloudflare-workers-ai",
  "google-vertex",
  "github-copilot",
  "typesafe",
]);
/** The ones most people have, first; the rest by name. */
const FIRST = [
  "anthropic",
  "openai",
  "google",
  "openrouter",
  "deepseek",
  "xai",
  "groq",
  "mistral",
];

/** The id of a model behind the user's own OpenAI-compatible address. */
export const CUSTOM_PROVIDER = "custom";

/** Every provider a user can bring a key for, from the installed Pi. */
export async function keyProviders(): Promise<CatalogProvider[]> {
  const r = await modelRuntime();
  const rank = (id: string) => FIRST.indexOf(id) + 1 || FIRST.length + 1;
  return r
    .getProviders()
    .filter((p: any) => p.auth?.apiKey?.login && !NOT_BY_KEY.has(p.id))
    .map((p: any) => ({
      id: String(p.id),
      name: String(p.name || p.id),
      models: r
        .getModels(p.id)
        .filter((m: any) => PROXIED_APIS.has(m.api))
        .map((m: any) => ({
          id: String(m.id),
          name: String(m.name || m.id),
          contextWindow: Number(m.contextWindow) || 0,
        })),
    }))
    .filter((p) => p.models.length)
    .sort((a, b) => rank(a.id) - rank(b.id) || a.name.localeCompare(b.name));
}

/** The providers of `ids` that have a sign-in (a subscription), named as their sign-in is. */
export async function signInProviders(
  ids: string[]
): Promise<CatalogProvider[]> {
  const r = await modelRuntime();
  return ids.flatMap((id) => {
    const p: any = r.getProvider(id);
    if (!p?.auth?.oauth) return [];
    return [
      {
        id,
        name: String(p.auth.oauth.loginLabel || p.auth.oauth.name),
        models: r
          .getModels(id)
          .filter((m: any) => PROXIED_APIS.has(m.api))
          .map((m: any) => ({
            id: String(m.id),
            name: String(m.name || m.id),
            contextWindow: Number(m.contextWindow) || 0,
          })),
      },
    ];
  });
}

/** A fresh runtime with nothing in it: no key of ours, no file. */
async function emptyRuntime(credentials?: PiCredentialStore) {
  const pi = await loadPi();
  const { InMemoryCredentialStore } = await import(
    /* webpackIgnore: true */ ["@earendil-works", "pi-ai"].join("/")
  );
  return pi.ModelRuntime.create({
    credentials: credentials ?? new InMemoryCredentialStore(),
    modelsPath: null,
    refreshOnCreate: false,
  });
}

/**
 * A provider's own sign-in, run by Pi: `interaction` is told the link or the
 * device code to show and asked for what the user pastes back. Resolves with
 * the tokens; nothing is stored here. Every request of it (the start, the
 * polling, the exchange) goes out through `options.fetch`.
 */
export async function signIn(
  provider: string,
  interaction: PiSignIn,
  options: { deviceId: string; agentName: string; fetch: typeof fetch }
): Promise<PiCredential> {
  if (typeof options?.fetch !== "function") throw new Error(NO_PROXY);
  const runtime = await emptyRuntime();
  return withEgress(options.fetch, () =>
    runtime.login(provider, "oauth", interaction, {
      getDeviceId: () => options.deviceId,
      agentName: options.agentName,
    })
  );
}

/** Said when an own model is asked for with no proxy to send it through. */
export const NO_PROXY =
  "No proxy is available, so your own model can't be reached: Pilot never calls it from Xreacher's own address.";

export type OwnModelSpec = {
  /** A provider id of Pi's catalog, or CUSTOM_PROVIDER with `baseUrl`. */
  provider: string;
  model: string;
  /** The user's API key, or `credentials`: the store with their sign-in's tokens. */
  apiKey?: string;
  credentials?: PiCredentialStore;
  /** CUSTOM_PROVIDER: the OpenAI-compatible address, e.g. https://host/v1. */
  baseUrl?: string;
  /** CUSTOM_PROVIDER: the model's context window when the user gave one. */
  contextWindow?: number;
  /** Every request this model causes goes out through this (a proxy). Required: there is no direct way. */
  fetch: typeof fetch;
};

/**
 * A model runtime of its own for one workspace's key or sign-in: nothing of
 * it is shared with the process-wide one, and it holds no credential but the
 * one passed in (Pi would otherwise fall back to the environment's keys, which
 * are ours). Made per turn (a few ms). Null: the model is not in the catalog,
 * or the credential is not one the provider takes. Throws without a proxy
 * fetch: the runtime handed back sends everything through it.
 */
export async function ownRuntime(
  spec: OwnModelSpec
): Promise<{ runtime: PiRuntime; model: PiModel } | null> {
  if (typeof spec?.fetch !== "function") throw new Error(NO_PROXY);
  const runtime = await emptyRuntime(spec.credentials);
  if (spec.provider === CUSTOM_PROVIDER) {
    runtime.registerProvider(CUSTOM_PROVIDER, {
      name: "Custom",
      baseUrl: spec.baseUrl,
      apiKey: spec.apiKey,
      api: "openai-completions",
      models: [
        {
          id: spec.model,
          name: spec.model,
          reasoning: false,
          input: ["text"],
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
          contextWindow: spec.contextWindow || 128_000,
          maxTokens: 8_192,
          // What every OpenAI-compatible server takes (OpenAI's newer fields are refused by many).
          compat: {
            supportsStore: false,
            supportsDeveloperRole: false,
            maxTokensField: "max_tokens",
          },
        },
      ],
    } as any);
  } else if (spec.credentials) {
    const auth = await withEgress(spec.fetch, () =>
      runtime.checkAuth(spec.provider)
    );
    if (auth?.type !== "oauth") return null;
  } else {
    await runtime.setRuntimeApiKey(spec.provider, spec.apiKey ?? "");
    if (runtime.getProviderAuthStatus(spec.provider).source !== "runtime")
      return null;
  }
  const model = runtime.getModel(spec.provider, spec.model) as
    | PiModel
    | undefined;
  if (!model || !PROXIED_APIS.has((model as any).api)) return null;
  return { runtime: proxied(runtime, spec.fetch), model };
}

export type SessionOptions = {
  /** The stored session's id; a new one is made when absent. */
  id?: string;
  /** Stored entries, oldest first. */
  entries?: PiEntry[];
  model: PiModel;
  /** The workspace's own runtime (ownRuntime) when the model is theirs. */
  runtime?: PiRuntime;
  thinkingLevel: ThinkingLevel;
  tools: PiTool[];
  extensions?: PiExtension[];
  /** Where the transcript is compacted, in tokens of context. */
  compactAt?: number;
  /** Tokens of the latest messages a compaction keeps as they are. */
  keepRecent?: number;
};

/**
 * Loads deferred tools (toPiTool's `deferred`) by exact name, for the model's
 * next step. Their names are listed in the prompt; their descriptions and
 * schemas are sent only once loaded, which keeps the fixed prompt small. A
 * load is recorded in the transcript, so a rebuilt session keeps it. It
 * changes the request's tool list, so Claude writes its cached prefix again
 * once (measured): keep often-needed tools declared up front.
 */
export const LOAD_TOOLS = "load_tools";

function loadTools(): PiExtension {
  return (api: any) =>
    api.registerTool({
      name: LOAD_TOOLS,
      label: "load tools",
      description:
        "Load tools from the 'More tools' list in your instructions, by their exact names, several in one call. You can call them from your next step. Tools you already have need no loading.",
      parameters: {
        type: "object",
        properties: {
          names: {
            type: "array",
            items: { type: "string" },
            description: 'Exact tool names, e.g. ["mcp_update_campaign_flow"].',
          },
        },
        required: ["names"],
      },
      exposure: "model-only",
      defaultActive: false,
      async execute(_callId: string, params: any) {
        const active: string[] = api.getActiveTools();
        const deferred = new Set<string>(
          api
            .getAllTools()
            .filter((t: any) => t.exposure === "deferred")
            .map((t: any) => t.name)
        );
        const names = [
          ...new Set<string>((params?.names ?? []).map(String)),
        ].filter((n) => !active.includes(n));
        const found = names.filter((n) => deferred.has(n));
        const unknown = names.filter((n) => !deferred.has(n));
        if (found.length) api.setActiveTools([...active, ...found]);
        const text = [
          found.length
            ? `Loaded ${found.join(", ")}: call them from your next step.`
            : "Nothing new to load.",
          unknown.length
            ? `No tool named ${unknown.join(", ")}: use the exact names in More tools.`
            : "",
        ]
          .filter(Boolean)
          .join(" ");
        return {
          content: [{ type: "text", text }],
          details: {},
          ...(found.length || !unknown.length ? {} : { isError: true }),
        };
      },
    });
}

/** A session built from its entries, ready for one turn. */
export async function createSession(opts: SessionOptions): Promise<PiSession> {
  const pi = await loadPi();
  const deferred = new Set(
    opts.tools.filter((t) => t.exposure === "deferred").map((t) => t.name)
  );
  // A window of a million tokens is the most counted on. A smaller one (a
  // user's own model) compacts at three quarters of it at the latest, and
  // keeps less.
  const window = Math.min(opts.model.contextWindow || 1_000_000, 1_000_000);
  const wanted = opts.compactAt ?? 150_000;
  const compactAt = Math.min(wanted, Math.floor(window * 0.75));
  const keep = opts.keepRecent ?? 40_000;
  const settingsManager = pi.SettingsManager.inMemory({
    // Default "idle" sends keep-warm requests between turns, which cost money.
    cacheWarming: "off",
    enableInstallTelemetry: false,
    retry: { enabled: true, maxRetries: 2 },
    compaction: {
      enabled: true,
      // Pi compacts once the context passes the window minus this reserve.
      reserveTokens: Math.max(16_384, window - compactAt),
      keepRecentTokens:
        compactAt < wanted ? Math.min(keep, Math.floor(compactAt / 4)) : keep,
    },
  } as any);
  // One loader per session: extension state lives in it.
  const resourceLoader = new pi.DefaultResourceLoader({
    cwd: CWD,
    agentDir: AGENT_DIR,
    settingsManager,
    noExtensions: true,
    noSkills: true,
    noPromptTemplates: true,
    noThemes: true,
    noContextFiles: true,
    // The real prompt is set per run (before_agent_start), never stored.
    systemPrompt: "You are Pilot.",
    extensionFactories: [
      ...(deferred.size ? [loadTools()] : []),
      ...(opts.extensions ?? []),
    ],
  });
  await resourceLoader.reload();
  const { session } = await pi.createAgentSession({
    cwd: CWD,
    agentDir: AGENT_DIR,
    modelRuntime: opts.runtime ?? (await modelRuntime()),
    model: opts.model,
    thinkingLevel: opts.thinkingLevel,
    // No read/bash/edit/write on the server: only the tools passed in.
    noTools: "builtin",
    customTools: opts.tools,
    resourceLoader,
    settingsManager,
    sessionManager: pi.SessionManager.inMemory(
      CWD,
      opts.id ? { id: opts.id } : undefined,
      opts.entries as any
    ),
  });
  // Exactly this turn's tools: a rebuilt session would otherwise also restore
  // the ones an earlier turn declared. Deferred ones only once loaded (kept
  // from earlier turns while this turn still has them).
  const loaded = [...declaredIn(opts.entries ?? [])].filter((name) =>
    deferred.has(name)
  );
  session.setActiveToolsByName([
    ...opts.tools.filter((t) => !deferred.has(t.name)).map((t) => t.name),
    ...loaded,
    ...(deferred.size ? [LOAD_TOOLS] : []),
  ]);
  // The model is always passed in, and the level set after it: a model switch
  // moves the level to one the new model has.
  if (session.model?.id !== opts.model.id) await session.setModel(opts.model);
  session.setThinkingLevel(opts.thinkingLevel);
  return session;
}

/** The tools the transcript declares by its end (Pi records each change on a system message). */
function declaredIn(entries: PiEntry[]): Set<string> {
  const tools = new Set<string>();
  for (const e of entries as any[]) {
    const m = e?.type === "message" ? e.message : null;
    if (m?.role !== "system") continue;
    for (const t of m.toolsRemoved ?? []) tools.delete(t.name);
    for (const t of m.toolsAdded ?? []) tools.add(t.name);
  }
  return tools;
}

/** Switch the model of a running session, then set its thinking level again. */
export async function switchModel(
  session: PiSession,
  model: PiModel,
  thinkingLevel: ThinkingLevel
): Promise<void> {
  await session.setModel(model);
  session.setThinkingLevel(thinkingLevel);
}

/**
 * Hands each entry Pi adds to `save`, in order, once. Pi tells listeners about
 * a message before it appends its entry, so the new entries are looked for on
 * every event (the next one sees it); call the returned flush once more after
 * the run.
 */
export function onNewEntries(
  session: PiSession,
  from: number,
  save: (entries: PiEntry[], from: number) => void
): () => void {
  let seen = from;
  const flush = () => {
    const entries = session.sessionManager.getEntries();
    if (entries.length <= seen) return;
    const fresh = entries.slice(seen);
    const at = seen;
    seen = entries.length;
    save(fresh, at);
  };
  session.subscribe(() => flush());
  return flush;
}

/**
 * A plain JSON-Schema tool as a Pi tool. `run` returns the text the model
 * reads; `terminate` ends the run after this batch (Pi stops only when every
 * call of the batch says so). `deferred`: see LOAD_TOOLS.
 */
export function toPiTool(def: {
  name: string;
  label: string;
  description: string;
  parameters: unknown;
  /** Declared to the model only once loaded with load_tools. */
  deferred?: boolean;
  run: (
    args: Record<string, unknown>,
    callId: string
  ) => Promise<{ text: string; isError?: boolean; terminate?: boolean }>;
}): PiTool {
  return {
    name: def.name,
    label: def.label,
    description: def.description,
    parameters: (def.parameters ?? { type: "object", properties: {} }) as any,
    ...(def.deferred ? { exposure: "deferred" as const } : {}),
    async execute(callId: string, params: unknown) {
      const out = await def.run(
        (params ?? {}) as Record<string, unknown>,
        callId
      );
      return {
        content: [{ type: "text" as const, text: out.text }],
        details: {},
        ...(out.isError ? { isError: true } : {}),
        ...(out.terminate ? { terminate: true } : {}),
      };
    },
  } as PiTool;
}
