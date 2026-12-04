export type Provider = "openai" | "gemini";
import hosts from "./allowed-hosts.json";
import { AI_KEY as AI_DOC_KEY, deleteDoc, readDoc, writeDoc } from "./store";
export const ALLOWED_HOSTS: string[] = hosts;
export type AIConfig = { provider: Provider; apiKey: string; baseUrl: string; model: string; remember: boolean };
export type Msg = { role: "user" | "assistant"; content: string };

export const AI_KEY = "mindcraft:ai:v1";
/** Keys used by releases before the rename. Read once so an existing key is not lost. */
export const LEGACY_AI_KEYS = ["mdcraft:ai:v1"];
export const DEFAULTS: Record<Provider, { baseUrl: string; model: string; label: string }> = {
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", label: "OpenAI-compatible" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-3.5-flash-lite", label: "Google Gemini" },
};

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
  return { provider, apiKey: str(j.apiKey, ""), baseUrl: str(j.baseUrl, DEFAULTS[provider].baseUrl), model: provider === "gemini" ? currentModel(model) : model, remember: remembered };
}

/** A key kept for this session only lives in sessionStorage; a remembered key lives in IndexedDB
 *  with the notes. Session storage is checked first because that is the more recent choice. */
export async function loadConfig(): Promise<AIConfig> {
  for (const key of [AI_KEY, ...LEGACY_AI_KEYS]) {
    try {
      const raw = sessionStorage.getItem(key);
      if (raw) return parseConfig(JSON.parse(raw), false);
    } catch {
      /* blocked or unreadable: fall through */
    }
  }
  try {
    const stored = await readDoc<unknown>(AI_DOC_KEY);
    if (stored) return parseConfig(stored, true);
  } catch {
    /* storage unavailable: no saved key */
  }
  return emptyConfig();
}

/** Throws when the device refuses the write, so the settings screen can say the key was not saved. */
export async function saveConfig(c: AIConfig): Promise<void> {
  const data = { provider: c.provider, apiKey: c.apiKey, baseUrl: c.baseUrl, model: c.model };
  if (c.remember) {
    await writeDoc(AI_DOC_KEY, data);
    try {
      sessionStorage.removeItem(AI_KEY);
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
export async function complete(cfg: AIConfig, system: string, messages: Msg[], signal?: AbortSignal): Promise<string> {
  if (!hasKey(cfg)) throw new AIError("No API key set. Add one in AI settings.");
  let u: URL;
  try { u = new URL(cfg.baseUrl.trim()); } catch { throw new AIError("The base URL is not valid."); }
  if (u.protocol !== "https:") throw new AIError("Only https:// endpoints are allowed, so your key is never sent in plain text.");
  if (!ALLOWED_HOSTS.includes(u.hostname)) throw new AIError(`${u.hostname} is not on the allowed list. Allowed: ${ALLOWED_HOSTS.join(", ")}. The app's security policy blocks other hosts so a bug can never send your key somewhere else.`);
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 90_000);
  signal?.addEventListener("abort", () => ctl.abort());
  try {
    let res: Response;
    const base = cfg.baseUrl.trim().replace(/\/+$/, "");
    if (cfg.provider === "gemini") {
      res = await fetch(`${base}/models/${encodeURIComponent(cfg.model.trim())}:generateContent`, {
        method: "POST", signal: ctl.signal,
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
      method: "POST", signal: ctl.signal,
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey.trim()}` },
      body: JSON.stringify({ model: cfg.model.trim(), messages: [{ role: "system", content: system }, ...messages] }),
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
