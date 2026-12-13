"use client";
import { EMBEDDING_PROVIDERS, embeddingProvider } from "@/lib/embedding-providers";
import { aiProvider, type AIConfig } from "@/lib/ai";
import type { useSemantic } from "./useSemantic";

type SemanticControls = ReturnType<typeof useSemantic>;
const action = "rounded-lg border border-line px-3 py-2 text-sm active:bg-line disabled:opacity-40";

export default function SemanticSettings({ semantic, cfg, spaceName, confirm }: {
  semantic: SemanticControls; cfg: AIConfig; spaceName: string; confirm: (message: string) => Promise<boolean>;
}) {
  const provider = aiProvider(cfg);
  const spec = embeddingProvider(provider) ? EMBEDDING_PROVIDERS[provider] : null;
  const progress = semantic.progress;
  const { complete, pending, chunks } = semantic.counts;
  const sameModel = !!semantic.config;
  const enabled = !!semantic.meta && sameModel;
  return <section aria-labelledby="semantic-heading" className="space-y-2 rounded-lg bg-panel p-3 text-sm">
    <div className="flex items-start justify-between gap-4">
      <div>
        <h3 id="semantic-heading" className="font-medium">Semantic search</h3>
        <p className="text-xs text-dim">Search by meaning in <b dir="auto">{spaceName || "this space"}</b>. Typing still matches words locally.</p>
      </div>
      <button type="button" role="switch" aria-label="Semantic search in this space" aria-checked={enabled} disabled={!!progress || (!enabled && (!semantic.draft || !semantic.loaded || semantic.failed))} className={`${action} shrink-0`} onClick={() => {
        if (enabled) void semantic.disable();
        else void semantic.buildIndex(confirm);
      }}>{enabled ? "On" : "Off"}</button>
    </div>
    <p role="status" className="text-dim">{semantic.failed ? "Couldn't read the semantic index." : !semantic.loaded ? "Reading this device…" : progress ? `Saved ${progress.done} of ${progress.total} passages.` :
      !enabled ? (semantic.meta ? "Paused. This index was approved for different settings or the shared key is missing." : "Off. No notes or queries are sent for semantic search.") :
        pending ? `Index is stale: ${complete} notes ready, ${pending} to index.` : `On. ${complete} notes indexed, ${chunks} passages.`}</p>
    {spec ? <p className="text-xs text-dim">{spec.model} · {spec.dimensions} dimensions. {spec.language}</p> : <p className="text-xs text-dim">Your selected provider does not have a verified embedding service.</p>}
    {spec && !semantic.draft && <p className="text-xs text-dim">{provider === "together" ? "Save your shared key and dedicated endpoint above." : "Save your shared API key above to turn this on."}</p>}
    {progress && <progress aria-label="Semantic index progress" value={progress.done} max={Math.max(progress.total, 1)} className="h-2 w-full accent-accent" />}
    <div className="flex flex-wrap gap-2">
      {progress ? <button className={action} onClick={semantic.cancel}>Stop indexing</button> : <button className={`${action} bg-accent text-[rgb(var(--on-accent))]`} disabled={!semantic.draft || !semantic.loaded || semantic.failed} onClick={() => void semantic.buildIndex(confirm)}>
        {sameModel && pending ? (chunks ? "Update or resume index" : "Resume semantic index") : "Build semantic index"}
      </button>}
      {semantic.meta && <button className={action} disabled={!!progress} onClick={() => void semantic.disable()}>Turn off and clear index</button>}
    </div>
    {semantic.message && <p role="status" className="text-xs text-dim">{semantic.message}</p>}
  </section>;
}
