"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { EMBEDDING_PROVIDERS, embeddingProvider, validModel, type EmbeddingConfig } from "@/lib/embedding-providers";
import { blankSemantic, clearSemantic, approveSemantic, readSemantic, readSemanticMeta, type SemanticSnapshot } from "@/lib/semantic-store";
import { planIndex, buildSemantic, lookupSemantic, semanticStatus, signatureOf, type LookupSemantic } from "@/lib/semantic";
import type { Note } from "@/lib/notes";

export type SemanticBuild = { done: number; total: number };
type ConfirmBuild = (message: string) => Promise<boolean>;
const updates = "mindcraft:semantic-index";

export function useSemantic(space: string, notes: Note[], showSettings: boolean) {
  const [stored, setStored] = useState<{ space: string; data: SemanticSnapshot; failed?: boolean } | null>(null);
  const [session, setSession] = useState<{ space: string; approval: string; apiKey: string } | null>(null);
  const [run, setRun] = useState<{ space: string; progress: SemanticBuild } | null>(null);
  const [feedback, setFeedback] = useState<{ space: string; text: string } | null>(null);
  const [epoch, setEpoch] = useState(0);
  const channel = useRef<BroadcastChannel | null>(null);
  const build = useRef<AbortController | null>(null);
  const active = useRef<{ space: string; notes: Note[]; byId: Map<string, Note> }>({ space, notes, byId: new Map() });
  useEffect(() => { active.current = { space, notes, byId: new Map(notes.map((n) => [n.id, n])) }; }, [space, notes]);
  useEffect(() => {
    if (!space) return;
    const sink = typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel(updates);
    channel.current = sink;
    if (sink) sink.onmessage = ({ data }) => {
      if (data?.space !== space && data?.space !== "*") return;
      if (data?.stop) build.current?.abort();
      setEpoch((n) => n + 1);
    };
    return () => { build.current?.abort(); sink?.close(); channel.current = null; };
  }, [space]);
  useEffect(() => {
    if (!space) return;
    let alive = true;
    // Never fetch vectors at startup. Only read the small approval record after the notebook is ready.
    // Settings loads progress on demand; queries load vectors only after the lexical fast path declines.
    const timer = setTimeout(() => {
      const get = showSettings ? readSemantic(space) : readSemanticMeta(space).then((meta) => ({ ...blankSemantic(), meta }));
      void get.then((data) => {
        if (alive) setStored({ space, data });
      }).catch(() => {
        if (alive) setStored({ space, data: blankSemantic(), failed: true });
      });
    }, 0);
    return () => { alive = false; clearTimeout(timer); };
  }, [space, showSettings, epoch]);
  const data = stored?.space === space ? stored.data : null;
  const meta = data?.meta;
  const config = useMemo(() => {
    if (!meta || !embeddingProvider(meta.provider) || !validModel(meta.provider, meta.model)) return null;
    const key = session?.space === space && session.approval === meta.approval ? session.apiKey : meta.apiKey;
    return key ? { provider: meta.provider, model: meta.model, apiKey: key } : null;
  }, [meta, session, space]);
  const counts = useMemo(() => showSettings && data?.meta ? semanticStatus(data, notes) : { complete: 0, pending: 0, chunks: 0 }, [data, notes, showSettings]);
  const say = (text: string) => { if (active.current.space === space) setFeedback({ space, text }); };

  async function buildIndex(draft: EmbeddingConfig, remember: boolean, confirm: ConfirmBuild) {
    if (!space || !data || build.current || !draft.apiKey.trim() || !validModel(draft.provider, draft.model)) return;
    const ctl = new AbortController();
    build.current = ctl;
    const provider = EMBEDDING_PROVIDERS[draft.provider];
    const snapshotNotes = active.current.notes;
    const isHere = () => active.current.space === space;
    const current = (n: Note) => {
      const other = active.current.byId.get(n.id);
      return isHere() && !!other && other.updated === n.updated && signatureOf(other) === signatureOf(n);
    };
    try {
      const before = await readSemantic(space);
      const plan = planIndex(snapshotNotes, before, draft);
      const count = plan.pending.filter(({ inputs, done }) => inputs.length > done).length;
      const tokens = plan.tokens >= 1_000 ? `${(plan.tokens / 1_000).toFixed(1)}k` : String(plan.tokens);
      const replacing = before.meta && (before.meta.provider !== draft.provider || before.meta.model !== draft.model);
      const yes = await confirm(`Send ${count} ${count === 1 ? "note" : "notes"}, ~${tokens} tokens, to ${provider.label}. After this, searches you submit with Enter and questions you ask in AI can also send the query to ${provider.label} when word matches aren't enough. Edits don't upload on their own.${replacing ? " This replaces this space's old semantic index." : ""}\n\n${provider.privacy}`);
      if (!yes || ctl.signal.aborted || !isHere()) return;
      if (!plan.pending.every(({ note }) => current(note))) throw new Error("The notes changed. Review the new estimate to build the index.");
      const approved = await approveSemantic(space, draft, remember, before.meta?.approval ?? null);
      setSession(remember ? null : { space, approval: approved.approval, apiKey: draft.apiKey });
      if (isHere()) setStored({ space, data: { meta: approved, notes: before.meta?.generation === approved.generation ? before.notes : new Map() } });
      channel.current?.postMessage({ space, stop: true });
      ctl.signal.throwIfAborted();
      if (!isHere()) return;
      setRun({ space, progress: { done: 0, total: plan.total } });
      say("");
      await buildSemantic({ plan, before, meta: approved, config: draft, signal: ctl.signal, current,
        progress: (done) => { if (isHere()) setRun({ space, progress: { done, total: plan.total } }); } });
      say(plan.total ? "Semantic index is ready." : "Semantic search is on. No note text needed to be sent.");
    } catch (err) {
      say(ctl.signal.aborted ? "Indexing stopped. Finished batches are saved." : `${err instanceof TypeError ? "Couldn't reach the provider from this browser." : err instanceof Error ? err.message : "Couldn't build the index."} Finished batches are kept. Review the estimate to resume.`);
    } finally {
      if (build.current === ctl) {
        build.current = null;
        if (isHere()) {
          setRun(null);
          setEpoch((n) => n + 1);
          channel.current?.postMessage({ space });
        }
      }
    }
  }

  async function disable() {
    build.current?.abort();
    try {
      await clearSemantic(space);
      if (active.current.space === space) {
        setSession(null);
        setStored({ space, data: blankSemantic() });
        say("Semantic search is off. Its local index and saved key were removed.");
        channel.current?.postMessage({ space, stop: true });
      }
    } catch { say("Couldn't remove the semantic index from this device."); }
  }

  const lookup = useCallback<LookupSemantic>(async (q, lexical, limit, signal) => {
    if (!config || !meta) return [];
    const snapshot = await readSemantic(space);
    signal.throwIfAborted();
    if (snapshot.meta?.approval !== meta.approval) return [];
    const hits = await lookupSemantic(snapshot, config, notes, q, lexical, limit, signal);
    signal.throwIfAborted();
    if (active.current.space !== space) return [];
    const currentNotes = new Map(active.current.notes.map((n) => [n.id, n]));
    return hits.filter(({ note }) => {
      const now = currentNotes.get(note.id);
      return now && now.updated === note.updated && signatureOf(now) === signatureOf(note);
    });
  }, [config, meta, notes, space]);

  return {
    buildIndex, disable, cancel: () => build.current?.abort(),
    loaded: !!data, failed: stored?.space === space && !!stored.failed,
    progress: run?.space === space ? run.progress : null, message: feedback?.space === space ? feedback.text : "",
    config, meta, counts, lookup: config && meta?.indexed && !run ? lookup : undefined,
  };
}

export function broadcastSemanticErase() {
  if (typeof BroadcastChannel === "undefined") return;
  const bus = new BroadcastChannel(updates);
  bus.postMessage({ space: "*", stop: true });
  bus.close();
}
