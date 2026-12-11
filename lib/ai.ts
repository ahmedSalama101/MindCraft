export type Provider = "openai" | "gemini";
import hosts from "./allowed-hosts.json";
import { AI_KEY as AI_DOC_KEY, deleteDoc, readDoc, writeDoc } from "./store";
export const ALLOWED_HOSTS: string[] = hosts;
export const AI_FEATURES = {
  ask: "Ask your notes", draft: "Draft a note", summarize: "Summarize a note", tasks: "Make tasks", related: "Related notes",
  weekly: "Weekly review", tags: "Suggest tags", duplicates: "Find duplicates", translate: "Translate a note",
  selection: "Act on a selection", hidden: "Hidden links", write: "Write notes",
} as const;
export type AIFeature = keyof typeof AI_FEATURES;
export type AIConfig = { provider: Provider; apiKey: string; baseUrl: string; model: string; remember: boolean;
  features?: Partial<Record<AIFeature, boolean>>; togetherEndpoint?: string;
  /** A model named for one feature, which wins over the chat model. Empty or absent means "use the chat
   *  model", which is what every install has today. lib/ai-models.ts is the only reader. */
  models?: Partial<Record<AIFeature, string>> };
/** The features that send note text for a purpose the person has not asked for before: a review of the week,
 *  tags, a merge of two notes, a translation. They are off until the switch in AI settings says otherwise,
 *  in this device's own record. The older features keep their old reading - on unless turned off - because
 *  changing that would silently switch off an install that already relies on them. */
export const OFF_BY_DEFAULT: ReadonlySet<AIFeature> = new Set<AIFeature>(["weekly", "tags", "duplicates", "translate", "selection", "hidden", "write"]);
export const featureOn = (cfg: AIConfig, key: AIFeature) =>
  OFF_BY_DEFAULT.has(key) ? cfg.features?.[key] === true : cfg.features?.[key] !== false;
export type Msg = { role: "user" | "assistant"; content: string };

export const AI_KEY = "mindcraft:ai:v1";
const AI_FEATURE_DOC = "ai:features";
/** Keys used by releases before the rename. Read once so an existing key is not lost. */
export const LEGACY_AI_KEYS = ["mdcraft:ai:v1"];
export const DEFAULTS: Record<Provider, { baseUrl: string; model: string; label: string }> = {
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", label: "OpenAI-compatible" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-3.5-flash-lite", label: "Google Gemini" },
};

/** `provider` in the old record meant request format, not who actually receives the text. Keep that
 * record readable and use the HTTPS hostname as the shared provider identity. */
export const AI_PROVIDERS = {
  gemini: { label: "Google Gemini", baseUrl: DEFAULTS.gemini.baseUrl, model: DEFAULTS.gemini.model },
  openai: { label: "OpenAI", baseUrl: DEFAULTS.openai.baseUrl, model: DEFAULTS.openai.model },
  openrouter: { label: "OpenRouter", baseUrl: "https://openrouter.ai/api/v1", model: "", privacy: "OpenRouter routes to third-party model hosts. Chat follows your OpenRouter routing, logging and training settings; settings for free and paid models may differ. The embedding route excludes hosts that train on inputs." },
  groq: { label: "Groq", baseUrl: "https://api.groq.com/openai/v1", model: "", privacy: "Groq says it does not use customer data to train its models. Its retention and account controls may differ by feature." },
  mistral: { label: "Mistral", baseUrl: "https://api.mistral.ai/v1", model: "" },
  together: { label: "Together", baseUrl: "https://api.together.xyz/v1", model: "" },
  deepseek: { label: "DeepSeek", baseUrl: "https://api.deepseek.com/v1", model: "", privacy: "DeepSeek receives the prompts and note text you send to chat. Review its API terms before sending personal or confidential content. No embedding model is documented." },
} as const;
export type AIProvider = keyof typeof AI_PROVIDERS;
export function aiProvider(cfg: AIConfig): AIProvider | undefined {
  try {
    const url = new URL(cfg.baseUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.port || url.search || url.hash) return;
    if (url.hostname === "api-inference.together.ai" && cfg.provider === "openai") return "together";
    return (Object.keys(AI_PROVIDERS) as AIProvider[]).find((p) => new URL(AI_PROVIDERS[p].baseUrl).hostname === url.hostname && (p === "gemini") === (cfg.provider === "gemini"));
  } catch { /* Invalid old or draft URL; never send against it. */ }
}
export function chooseAIProvider(cfg: AIConfig, p: AIProvider): AIConfig {
  return { ...cfg, provider: p === "gemini" ? "gemini" : "openai", baseUrl: AI_PROVIDERS[p].baseUrl, model: AI_PROVIDERS[p].model,
    apiKey: aiProvider(cfg) === p ? cfg.apiKey : "" };
}

/** Gemini models Google has retired, mapped to the replacement named in its deprecation notices
 *  (ai.google.dev/gemini-api/docs/models). A saved config pointing at one is moved forward on load,
 *  so an older install does not fail with a 404 on the first question. */
export const RETIRED_MODELS: Record<string, string> = {
  "gemini-2.5-flash": "gemini-3.5-flash-lite",
  "gemini-2.5-pro": "gemini-3.8-flash",
  "gemini-2.0-flash": "gemini-3.5-flash-lite",
  "gemini-2.0-flash-lite": "gemini-3.5-flash-lite",
  "gemini-1.5-flash": "gemini-3.5-flash-lite",
  "gemini-1.5-flash-8b": "gemini-3.5-flash-lite",
  "gemini-1.5-pro": "gemini-3.5-flash-lite",
};
export const currentModel = (model: string) => RETIRED_MODELS[model.trim().toLowerCase()] ?? model;

export const emptyConfig = (): AIConfig => ({ provider: "gemini", apiKey: "", baseUrl: DEFAULTS.gemini.baseUrl, model: DEFAULTS.gemini.model, remember: true });
export const hasKey = (c: AIConfig) => c.apiKey.trim().length > 0;

function parseConfig(raw: unknown, remembered: boolean): AIConfig {
  const base = emptyConfig();
  const j = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const provider: Provider = j.provider === "openai" ? "openai" : "gemini";
  const str = (v: unknown, d: string) => (typeof v === "string" ? v.slice(0, 300) : d);
  const model = str(j.model, base.model);
  const features: AIConfig["features"] = {};
  if (j.features && typeof j.features === "object") {
    const raw = j.features as Record<string, unknown>;
    for (const k of Object.keys(AI_FEATURES) as AIFeature[]) if (typeof raw[k] === "boolean") features[k] = raw[k];
  }
  const models: AIConfig["models"] = {};
  if (j.models && typeof j.models === "object") {
    const raw = j.models as Record<string, unknown>;
    for (const k of Object.keys(AI_FEATURES) as AIFeature[]) if (typeof raw[k] === "string" && raw[k].trim()) models[k] = raw[k].trim().slice(0, 200);
  }
  return { features, models, togetherEndpoint: str(j.togetherEndpoint, ""), provider, apiKey: str(j.apiKey, ""), baseUrl: str(j.baseUrl, DEFAULTS[provider].baseUrl), model: provider === "gemini" ? currentModel(model) : model, remember: remembered };
}

/** A key kept for this session only lives in sessionStorage; a remembered key lives in IndexedDB
 *  with the notes. Session storage is checked first because that is the more recent choice. */
export async function loadConfig(): Promise<AIConfig> {
  const featureSettings = readDoc<AIConfig["features"]>(AI_FEATURE_DOC).catch(() => null);
  const withFeatures = async (config: AIConfig) => ({ ...config, features: (await featureSettings) ?? config.features });
  for (const key of [AI_KEY, ...LEGACY_AI_KEYS]) {
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) return withFeatures(parseConfig(JSON.parse(raw), false));
    } catch {
      /* blocked or unreadable: fall through */
    }
  }
  try {
    const stored = await readDoc<unknown>(AI_DOC_KEY);
    if (stored) return withFeatures(parseConfig(stored, true));
  } catch {
    /* storage unavailable: no saved key */
  }
  return withFeatures(emptyConfig());
}

/** Throws when the device refuses the write, so the settings screen can say the key was not saved. */
export async function saveAIFeatures(features: AIConfig["features"]): Promise<void> {
  await writeDoc(AI_FEATURE_DOC, features ?? {});
}

export async function saveConfig(c: AIConfig): Promise<void> {
  const data = { provider: c.provider, apiKey: c.apiKey, baseUrl: c.baseUrl, model: c.model, features: c.features, models: c.models, togetherEndpoint: c.togetherEndpoint };
  if (c.remember) {
    await writeDoc(AI_DOC_KEY, data);
    try {
      for (const key of [AI_KEY, ...LEGACY_AI_KEYS]) sessionStorage.removeItem(key);
    } catch {
      /* nothing to clear */
    }
    return;
  }
  sessionStorage.setItem(AI_KEY, JSON.stringify(data));
  try {
    await deleteDoc(AI_DOC_KEY);
  } catch {
    /* the session copy is what matters here */
  }
}

export class AIError extends Error {
  /** When a 404 names a replacement model, this holds it so the UI can offer a one-tap switch. */
  suggestedModel?: string;
}

/** Pulls the replacement model out of a provider's 404 text, e.g. "use models/gemini-3.5-flash-lite". */
export function modelFromMessage(text: string): string | undefined {
  // "…update your code to use models/X", "…route to models/X", "use X instead"
  const use = text.match(/(?:to use|use|switch to|route to|instead use)\s+`?models\/([a-z0-9][a-z0-9._-]{1,60})/i)
    || text.match(/(?:use|switch to)\s+`?([a-z][a-z0-9._-]{2,60})`?\s+instead/i);
  if (use) return use[1].replace(/[._-]+$/, "");
  const all = Array.from(text.matchAll(/models\/([a-z0-9][a-z0-9._-]{1,60})/gi)).map((m) => m[1]);
  // A 404 that names two models is naming the one that failed first and the replacement second.
  return all.length > 1 ? all[all.length - 1].replace(/[._-]+$/, "") : undefined;
}

async function readError(res: Response): Promise<AIError> {
  let detail = "";
  try { const j = await res.json(); detail = j?.error?.message || j?.message || ""; } catch { /* no json */ }
  const fail = (msg: string) => new AIError(detail ? `${msg} ${detail}` : msg);
  if (res.status === 401 || res.status === 403) return fail(`The provider rejected your API key (${res.status}). Check the key in AI settings.`);
  if (res.status === 400 && /api key/i.test(detail)) return new AIError("The provider says the API key is not valid. Check the key in AI settings.");
  if (res.status === 404) {
    const e = fail("Model or endpoint not found (404). Check the model name and base URL.");
    const next = modelFromMessage(detail);
    if (next) e.suggestedModel = next;
    return e;
  }
  if (res.status === 429) return new AIError("Rate limit or quota reached (429). Wait a bit or check your plan.");
  return fail(`Provider error ${res.status}.`);
}

/** Sends the conversation to the configured provider straight from the browser. No MindCraft server is involved. */
export async function complete(cfg: AIConfig, system: string, messages: Msg[], signal?: AbortSignal, model?: string): Promise<string> {
  // The model is the resolver's decision (lib/ai-models.ts), passed in; `cfg.model` is the fallback for the
  // connection test, which has no feature of its own.
  const chosen = (model ?? cfg.model).trim();
  if (!hasKey(cfg)) throw new AIError("No API key set. Add one in AI settings.");
  let u: URL;
  try { u = new URL(cfg.baseUrl.trim()); } catch { throw new AIError("The base URL is not valid."); }
  if (u.protocol !== "https:") throw new AIError("Only https:// endpoints are allowed, so your key is never sent in plain text.");
  if (!chosen) throw new AIError("Choose a chat model in AI settings first.");
  if (!aiProvider(cfg) || !ALLOWED_HOSTS.includes(u.hostname)) throw new AIError(`${u.hostname} is not on the allowed list. Allowed: ${ALLOWED_HOSTS.join(", ")}. The app's security policy blocks other hosts so a bug can never send your key somewhere else.`);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 90_000);
  signal?.addEventListener("abort", () => ctl.abort());
  try {
    let res: Response;
    const base = cfg.baseUrl.trim().replace(/\/+$/, "");
    if (cfg.provider === "gemini") {
      res = await fetch(`${base}/models/${encodeURIComponent(chosen)}:generateContent`, {
        method: "POST", signal: ctl.signal, redirect: "error", credentials: "omit",
        headers: { "Content-Type": "application/json", "x-goog-api-key": cfg.apiKey.trim() },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: messages.map((m) => ({ role: m.role === "assistant" ? "model" : "user", parts: [{ text: m.content }] })),
        }),
      });
      if (!res.ok) throw await readError(res);
      const j = await res.json();
      const text = j?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text || "").join("") || "";
      if (!text) throw new AIError(j?.promptFeedback?.blockReason ? `The request was blocked (${j.promptFeedback.blockReason}).` : "The model returned an empty answer.");
      return text.trim();
    }
    res = await fetch(`${base}/chat/completions`, {
      method: "POST", signal: ctl.signal, redirect: "error", credentials: "omit",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey.trim()}` },
      body: JSON.stringify({ model: chosen, messages: [{ role: "system", content: system }, ...messages] }),
    });
    if (!res.ok) throw await readError(res);
    const j = await res.json();
    const text = j?.choices?.[0]?.message?.content || "";
    if (!text) throw new AIError("The model returned an empty answer.");
    return String(text).trim();
  } catch (e) {
    if (e instanceof AIError) throw e;
    if ((e as Error).name === "AbortError") throw new AIError(signal?.aborted ? "Cancelled." : "The request timed out after 90 seconds.");
    throw new AIError("Could not reach the provider. Check your connection, the base URL, and that the endpoint allows browser (CORS) requests.");
  } finally { clearTimeout(timer); }
}
