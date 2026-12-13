import { aiProvider, type AIConfig } from "./ai";

/** Fixed HTTPS destinations. No arbitrary URL, no redirects and no fallback to a different model. */
export const EMBEDDING_PROVIDERS = {
  gemini: {
    label: "Google Gemini", model: "gemini-embedding-2", dimensions: 768, batch: 16, minScore: 0.40,
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models/gemini-embedding-2:batchEmbedContents",
    privacy: "On unpaid Gemini API quota, Google may use what you send to improve and train its models, and reviewers may read it. Paid services don't use it for product improvement. Google applies the paid data terms in the EEA, Switzerland and the UK.",
    language: "Multilingual, including Arabic. Google reports cross-language retrieval results.",
  },
  openai: {
    label: "OpenAI", model: "text-embedding-3-large", dimensions: 1536, batch: 16, minScore: 0.30,
    endpoint: "https://api.openai.com/v1/embeddings",
    privacy: "OpenAI doesn't train on API inputs by default unless you opt in. Abuse monitoring logs may be kept for up to 30 days.",
    language: "Multilingual. OpenAI reports results on MIRACL, which includes Arabic.",
  },
  openrouter: {
    label: "OpenRouter", model: "qwen/qwen3-embedding-4b", dimensions: 2560, batch: 8, minScore: 0.40,
    endpoint: "https://openrouter.ai/api/v1/embeddings",
    privacy: "OpenRouter forwards text to DeepInfra. MindCraft asks OpenRouter to block this route if the host collects data for training. OpenRouter lists DeepInfra as no-training and zero retention. Your OpenRouter logging settings are separate.",
    language: "Qwen3 supports over 100 languages and has been evaluated on Arabic retrieval.",
  },
  mistral: {
    label: "Mistral", model: "mistral-embed", dimensions: 1024, batch: 16, minScore: 0.40,
    endpoint: "https://api.mistral.ai/v1/embeddings",
    privacy: "Mistral Studio's free mode may use inputs and outputs to train models unless you opt out. Pay-as-you-go customers can also opt out. Check your Mistral settings before sending private notes.",
    language: "Arabic retrieval is not verified. Choose Gemini, OpenAI, or OpenRouter for Arabic notes.",
  },
  groq: {
    label: "Groq", model: "nomic-embed-text-v1.5", dimensions: 768, batch: 8, minScore: 0.55,
    endpoint: "https://api.groq.com/openai/v1/embeddings",
    privacy: "Groq says it doesn't train on customer data. Check its data controls for retention.",
    language: "Experimental: Groq's SDK names this model, but it is not listed in the public model catalog. Your account might not have access. Arabic isn't verified.",
  },
  together: {
    label: "Together", model: "BAAI/bge-base-en-v1.5", dimensions: 768, batch: 8, minScore: 0.60,
    endpoint: "https://api-inference.together.ai/v1/embeddings",
    privacy: "Together's model training is off by default unless your organization opts in. This requires a paid dedicated deployment you already run; MindCraft doesn't create one.",
    language: "The available dedicated embedding model is English-only. Together no longer offers its multilingual serverless model. Choose another provider for Arabic.",
  },
} as const;

export type EmbeddingProvider = keyof typeof EMBEDDING_PROVIDERS;
export const embeddingProvider = (v: unknown): v is EmbeddingProvider =>
  typeof v === "string" && Object.hasOwn(EMBEDDING_PROVIDERS, v);
export type EmbeddingConfig = { provider: EmbeddingProvider; apiKey: string; model: string };

export function embeddingConfigOf(cfg: AIConfig): EmbeddingConfig | null {
  const provider = aiProvider(cfg);
  if (!embeddingProvider(provider) || !cfg.apiKey.trim()) return null;
  const model = provider === "together" ? cfg.togetherEndpoint?.trim() ?? "" : EMBEDDING_PROVIDERS[provider].model;
  return validModel(provider, model) ? { provider, model, apiKey: cfg.apiKey.trim() } : null;
}

export const validModel = (provider: EmbeddingProvider, model: string) => provider === "together"
  ? /^[a-z0-9][a-z0-9_-]{0,99}\/[a-z0-9][a-z0-9_-]{0,99}$/i.test(model)
  : model === EMBEDDING_PROVIDERS[provider].model;

const instruction = "Given a question, retrieve the passage from the notebook that answers it.";
export function embeddingInput(config: EmbeddingConfig, text: string, kind: "query" | "document", title?: string) {
  if (config.provider === "gemini") return kind === "query"
    ? `task: question answering | query: ${text}` : `title: ${title || "none"} | text: ${text}`;
  if (kind === "query" && config.provider === "openrouter") return `Instruct: ${instruction}\nQuery: ${text}`;
  if (config.provider === "groq") return `${kind === "query" ? "search_query" : "search_document"}: ${text}`;
  if (kind === "query" && config.provider === "together") return `Represent this sentence for searching relevant passages: ${text}`;
  return text;
}

export async function embed(config: EmbeddingConfig, texts: string[], kind: "query" | "document", signal: AbortSignal, titles?: string[]): Promise<Int8Array[]> {
  const { provider, apiKey, model } = config;
  const spec = EMBEDDING_PROVIDERS[provider];
  if (!apiKey.trim() || !validModel(provider, model) || texts.length < 1 || texts.length > spec.batch) {
    throw new Error("The embedding provider isn't configured for this request.");
  }
  const input = texts.map((text, i) => embeddingInput(config, text, kind, titles?.[i]));
  const gemini = provider === "gemini";
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (gemini) headers["x-goog-api-key"] = apiKey.trim();
  else headers.Authorization = `Bearer ${apiKey.trim()}`;
  const body = gemini ? { requests: input.map((text) => ({
    model: `models/${model}`, content: { parts: [{ text }] }, outputDimensionality: spec.dimensions,
  })) } : {
    model, input,
    ...(provider === "groq" ? { encoding_format: "float" } : {}),
    ...(provider === "openai" ? { dimensions: spec.dimensions, encoding_format: "float" } : {}),
    ...(provider === "openrouter" ? { encoding_format: "float", provider: { data_collection: "deny", only: ["deepinfra"], allow_fallbacks: false } } : {}),
  };
  signal.throwIfAborted();
  const request = new AbortController();
  const stop = () => request.abort(signal.reason);
  signal.addEventListener("abort", stop, { once: true });
  const deadline = setTimeout(() => request.abort(new Error("The provider didn't respond in time.")), 30_000);
  try {
    const response = await fetch(spec.endpoint, {
      method: "POST", headers, body: JSON.stringify(body), signal: request.signal,
      credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store",
    });
    if (!response.ok) {
      if (response.status === 401 || response.status === 403) throw new Error("The provider rejected the key or access to this model.");
      if (response.status === 404 && provider === "groq") throw new Error("Groq didn't make this embedding model available for this key.");
      if (response.status === 429) throw new Error("The provider's rate limit was reached. Wait a bit, then resume.");
      if (response.status === 402) throw new Error("The provider says this request needs credits. Check your plan before resuming.");
      throw new Error(`The provider couldn't embed this text (${response.status}).`);
    }
    const data = await response.json();
    const rows: unknown = gemini ? data?.embeddings : data?.data;
    if (!Array.isArray(rows) || rows.length !== texts.length) throw new Error("The provider returned an incomplete batch.");
    const values: Int8Array[] = [];
    rows.forEach((row, i) => {
      const index: unknown = gemini ? i : row?.index;
      const value: unknown = gemini ? row?.values : row?.embedding;
      if (typeof index !== "number" || !Number.isInteger(index) || index < 0 || index >= texts.length || values[index]
        || !Array.isArray(value) || value.length !== spec.dimensions || !value.every((n) => typeof n === "number" && Number.isFinite(n))) {
        throw new Error("The provider returned an unexpected embedding. No vectors from this batch were saved.");
      }
      values[index] = quantize(value);
    });
    return values;
  } finally {
    clearTimeout(deadline);
    signal.removeEventListener("abort", stop);
  }
}

/** Scale each vector by its peak absolute component. Its scale cancels in cosine. */
export function quantize(value: number[]): Int8Array {
  const max = value.reduce((peak, n) => Math.max(peak, Math.abs(n)), 0);
  if (max === 0) throw new Error("The provider returned an empty embedding.");
  return Int8Array.from(value, (n) => Math.round(n / max * 127));
}
