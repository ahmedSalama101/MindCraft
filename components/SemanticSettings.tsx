"use client";
import { useState } from "react";
import { EMBEDDING_PROVIDERS, embeddingProvider, validModel, type EmbeddingProvider } from "@/lib/embedding-providers";
import type { useSemantic } from "./useSemantic";

type SemanticControls = ReturnType<typeof useSemantic>;
const field = "w-full rounded-lg border border-line bg-bg px-3 py-2 text-sm";
const action = "rounded-lg border border-line px-3 py-2 text-sm active:bg-line disabled:opacity-40";

export default function SemanticSettings({ semantic, spaceName, confirm }: {
  semantic: SemanticControls; spaceName: string; confirm: (message: string) => Promise<boolean>;
}) {
  const [draftProvider, setDraftProvider] = useState<EmbeddingProvider | null>(null);
  const [draftKey, setDraftKey] = useState<string | null>(null);
  const [draftModel, setDraftModel] = useState<string | null>(null);
  const [rememberChoice, setRememberChoice] = useState<boolean | null>(null);
  const provider = draftProvider ?? semantic.config?.provider ?? semantic.meta?.provider ?? "gemini";
  const spec = EMBEDDING_PROVIDERS[provider] ?? EMBEDDING_PROVIDERS.gemini;
  const apiKey = draftKey ?? (semantic.config?.provider === provider ? semantic.config.apiKey : "");
  const model = provider === "together" ? draftModel ?? (semantic.meta?.provider === provider ? semantic.meta.model : "") : spec.model;
  const remember = rememberChoice ?? !!semantic.meta?.apiKey;
  const progress = semantic.progress;
  const { complete, pending, chunks } = semantic.counts;
  const updating = !!semantic.meta && semantic.meta.provider === provider && semantic.meta.model === model;
  return <section aria-labelledby="semantic-heading" className="mb-3">
    <h3 id="semantic-heading" className="mb-2 mt-6 text-xs font-semibold uppercase tracking-wide text-dim">Semantic search</h3>
    <div className="space-y-3 rounded-lg bg-panel p-4 text-sm">
      <p>Find notes by meaning in <b dir="auto">{spaceName || "this space"}</b>. Search as you type still matches words on this device.</p>
      <p role="status" className="text-dim">{semantic.failed ? "Couldn't read the semantic index." : !semantic.loaded ? "Reading this device…" : !semantic.meta ? "Off. No notes or queries are sent for semantic search." : progress ? `Saved ${progress.done} of ${progress.total} passages.` :
        !semantic.config ? `Add the key again to use the index. ${complete} notes ready.` : pending ? `Index is stale: ${complete} notes ready, ${pending} to index.` : `On. ${complete} notes indexed, ${chunks} passages.`}</p>
      {progress && <progress aria-label="Semantic index progress" value={progress.done} max={Math.max(progress.total, 1)} className="h-2 w-full accent-accent" />}
      <label className="block space-y-1">
        <span className="font-medium">Embedding provider</span>
        <select aria-label="Embedding provider" value={provider} className={field} disabled={!!progress} onChange={(ev) => {
          if (!embeddingProvider(ev.target.value)) return;
          setDraftProvider(ev.target.value); setDraftKey(null); setDraftModel(null); setRememberChoice(null);
        }}>
          {Object.entries(EMBEDDING_PROVIDERS).map(([id, p]) => <option key={id} value={id}>{p.label}{id === "together" ? " (dedicated deployment)" : ""}</option>)}
        </select>
      </label>
      <p className="text-xs text-dim">{spec.model} · {spec.dimensions} dimensions. {spec.language}</p>
      <p className="rounded-lg border border-line p-2.5 text-xs leading-relaxed">{spec.privacy}</p>
      {provider === "together" && <label className="block space-y-1"><span className="font-medium">Dedicated endpoint</span>
        <input value={model} onChange={(ev) => setDraftModel(ev.target.value)} disabled={!!progress} placeholder="your-project/endpoint-name" className={field} spellCheck={false} autoCapitalize="none" /></label>}
      <label className="block space-y-1"><span className="font-medium">Embedding API key</span>
        <input value={apiKey} type="password" onChange={(ev) => setDraftKey(ev.target.value)} disabled={!!progress} className={field} autoComplete="off" spellCheck={false} /></label>
      <label className="flex gap-2 text-xs text-dim"><input type="checkbox" checked={remember} disabled={!!progress} onChange={(ev) => setRememberChoice(ev.target.checked)} />Remember this key on this device</label>
      <div className="flex flex-wrap gap-2">
        {progress ? <button className={action} onClick={semantic.cancel}>Stop indexing</button> : <button className={`${action} bg-accent text-[rgb(var(--on-accent))]`} disabled={!apiKey.trim() || !semantic.loaded || semantic.failed || !validModel(provider, model.trim())} onClick={() => {
          void semantic.buildIndex({ provider, apiKey: apiKey.trim(), model: model.trim() }, remember, confirm);
        }}>{updating && pending ? (chunks ? "Update or resume index" : "Resume semantic index") : "Build semantic index"}</button>}
        {semantic.meta && <button className={action} disabled={!!progress} onClick={() => {
          setDraftKey(null); setDraftModel(null); setRememberChoice(null); void semantic.disable();
        }}>Turn off and clear index</button>}
      </div>
      {semantic.message && <p role="status" className="text-xs text-dim">{semantic.message}</p>}
    </div>
  </section>;
}
