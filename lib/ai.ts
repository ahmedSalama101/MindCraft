export type Provider = "openai" | "gemini";
import hosts from "./allowed-hosts.json";
export const ALLOWED_HOSTS: string[] = hosts;
export type AIConfig = { provider: Provider; apiKey: string; baseUrl: string; model: string; remember: boolean };
export type Msg = { role: "user" | "assistant"; content: string };

export const AI_KEY = "mdcraft:ai:v1";
export const DEFAULTS: Record<Provider, { baseUrl: string; model: string; label: string }> = {
  openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini", label: "OpenAI-compatible" },
  gemini: { baseUrl: "https://generativelanguage.googleapis.com/v1beta", model: "gemini-2.5-flash", label: "Google Gemini" },
};

export const emptyConfig = (): AIConfig => ({ provider: "gemini", apiKey: "", baseUrl: DEFAULTS.gemini.baseUrl, model: DEFAULTS.gemini.model, remember: true });
export const hasKey = (c: AIConfig) => c.apiKey.trim().length > 0;

export function loadConfig(): AIConfig {
  for (const store of [sessionStorage, localStorage]) {
    try {
      const raw = store.getItem(AI_KEY);
      if (raw) {
        const j = JSON.parse(raw);
        const base = emptyConfig();
        const provider: Provider = j.provider === "openai" ? "openai" : "gemini";
        const str = (v: unknown, d: string) => (typeof v === "string" ? v.slice(0, 300) : d);
        return { provider, apiKey: str(j.apiKey, ""), baseUrl: str(j.baseUrl, DEFAULTS[provider].baseUrl), model: str(j.model, base.model), remember: store === localStorage };
      }
    } catch { /* ignore */ }
  }
  return emptyConfig();
}
export function saveConfig(c: AIConfig) {
  const data = JSON.stringify({ provider: c.provider, apiKey: c.apiKey, baseUrl: c.baseUrl, model: c.model });
  try {
    if (c.remember) { localStorage.setItem(AI_KEY, data); sessionStorage.removeItem(AI_KEY); }
    else { sessionStorage.setItem(AI_KEY, data); localStorage.removeItem(AI_KEY); }
  } catch { /* storage full or blocked */ }
}

export class AIError extends Error {}

async function readError(res: Response): Promise<string> {
  let detail = "";
  try { const j = await res.json(); detail = j?.error?.message || j?.message || ""; } catch { /* no json */ }
  if (res.status === 401 || res.status === 403) return `The provider rejected your API key (${res.status}). Check the key in AI settings.${detail ? " " + detail : ""}`;
  if (res.status === 400 && /api key/i.test(detail)) return "The provider says the API key is not valid. Check the key in AI settings.";
  if (res.status === 404) return `Model or endpoint not found (404). Check the model name and base URL.${detail ? " " + detail : ""}`;
  if (res.status === 429) return "Rate limit or quota reached (429). Wait a bit or check your plan.";
  return `Provider error ${res.status}. ${detail}`.trim();
}

/** Sends the conversation to the configured provider straight from the browser. No MDCraft server is involved. */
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
      if (!res.ok) throw new AIError(await readError(res));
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
    if (!res.ok) throw new AIError(await readError(res));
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
