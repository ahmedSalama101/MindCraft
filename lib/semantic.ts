import { approxTokens, ANSWER_LIMITS } from "./answer";
import { embed, EMBEDDING_PROVIDERS, embeddingInput, type EmbeddingConfig } from "./embedding-providers";
import { indexableText } from "./index-text";
import { isDeleted, type Note } from "./notes";
import { indexedPassages, tokenize, type Passage, type SearchIndex, type Ranked } from "./retrieval";
import { commitSemanticBatch, readSemanticMeta, type SemanticMeta, type SemanticNote, type SemanticSnapshot } from "./semantic-store";
import { refuseWrite } from "./store";

const encoder = new TextEncoder();
const KEEP = 3;
const QUERY_CHARS = 1000;

/** `updated` is the usual check. A local signature also catches a restored/imported revision reusing
 * a timestamp, including between two tabs. It is never sent or used as a security credential. */
const signatures = new WeakMap<Note, string>();
export function signatureOf(note: Note): string {
  const cached = signatures.get(note);
  if (cached) return cached;
  const text = `${note.title}\0${note.content}`;
  let a = 0x811c9dc5, b = 0x6a09e667;
  for (let i = 0; i < text.length; i++) {
    a = Math.imul(a ^ text.charCodeAt(i), 0x01000193);
    b = Math.imul(b + text.charCodeAt(i), 0x85ebca6b) ^ (b >>> 11);
  }
  const signature = `${text.length}:${a >>> 0}:${b >>> 0}`;
  signatures.set(note, signature);
  return signature;
}

export function isCurrent(row: SemanticNote | undefined, note: Note, meta: SemanticMeta | null): row is SemanticNote {
  return !!row && !!meta && row.generation === meta.generation && row.updated === note.updated && row.signature === signatureOf(note);
}

export function semanticStatus(snapshot: SemanticSnapshot, notes: Note[]) {
  let complete = 0, chunks = 0, pending = 0;
  for (const note of notes) {
    if (isDeleted(note)) continue;
    const row = snapshot.notes.get(note.id);
    if (isCurrent(row, note, snapshot.meta)) {
      chunks += row.chunks.length;
      if (row.chunks.length === row.total) { complete++; continue; }
    }
    pending++;
  }
  return { complete, pending, chunks };
}

export function noteInputs(note: Note) {
  // Never send frontmatter or %%comments%% that the search already excludes. Mask first, keeping offsets.
  const text = indexableText(note.content);
  const title = note.title.replace(/\s+/g, " ").slice(0, 160);
  const passages = indexedPassages(text, ANSWER_LIMITS.maxPassageChars);
  if (!passages.length && title.trim()) passages.push({ text: "", start: 0, end: 0, headingPath: [] });
  return passages.map((passage) => ({ passage, title, text: [
    title,
    passage.headingPath.join(" / ").slice(0, 180),
    passage.text.trim(),
  ].filter(Boolean).join("\n") }));
}

export type PendingNote = ReturnType<typeof noteInputs>;
const forProvider = (input: PendingNote[number], config: EmbeddingConfig) => config.provider === "gemini"
  ? [input.passage.headingPath.join(" / ").slice(0, 180), input.passage.text.trim()].filter(Boolean).join("\n") || input.title
  : input.text;
export type IndexPlan = { pending: { note: Note; inputs: PendingNote; done: number }[]; total: number; tokens: number; removed: string[] };

export function planIndex(notes: Note[], snapshot: SemanticSnapshot, config: EmbeddingConfig): IndexPlan {
  const matches = snapshot.meta?.provider === config.provider && snapshot.meta.model === config.model;
  const live = new Set<string>();
  let total = 0, tokens = 0;
  const pending: IndexPlan["pending"] = [];
  for (const note of notes) {
    if (isDeleted(note)) continue;
    live.add(note.id);
    const row = snapshot.notes.get(note.id);
    const done = matches && isCurrent(row, note, snapshot.meta) ? row.chunks.length : 0;
    if (matches && isCurrent(row, note, snapshot.meta) && done === row.total) continue;
    const inputs = noteInputs(note);
    pending.push({ note, inputs, done });
    total += inputs.length - done;
    for (const chunk of inputs.slice(done)) {
      const text = embeddingInput(config, forProvider(chunk, config), "document", chunk.title);
      // Estimate from UTF-8 bytes, not UTF-16 length; Arabic and mixed text typically take more tokens.
      tokens += approxTokens(encoder.encode(text).length);
    }
  }
  return { pending, total, tokens, removed: matches ? [...snapshot.notes.keys()].filter((id) => !live.has(id)) : [] };
}

export function vectorNorm(v: Int8Array): number {
  let sum = 0;
  for (let i = 0; i < v.length; i++) sum += v[i] * v[i];
  return Math.sqrt(sum);
}

export async function buildSemantic({ plan, before, meta, config, signal, current, progress }: {
  plan: IndexPlan; before: SemanticSnapshot; meta: SemanticMeta; config: EmbeddingConfig; signal: AbortSignal;
  current: (note: Note) => boolean; progress: (complete: number) => void;
}) {
  type Piece = { row: SemanticNote; input: PendingNote[number]; note: Note };
  const batch: Piece[] = [];
  let done = 0;
  const flush = async () => {
    signal.throwIfAborted();
    refuseWrite();
    if (batch.length === 0) return;
    if ((await readSemanticMeta(meta.space))?.approval !== meta.approval || batch.some(({ note }) => !current(note))) {
      throw new Error("The notes or settings changed. Review the new estimate to resume.");
    }
    signal.throwIfAborted();
    refuseWrite();
    const gemini = config.provider === "gemini";
    const vectors = await embed(config, batch.map(({ input }) => forProvider(input, config)), "document", signal,
      gemini ? batch.map(({ input }) => input.title) : undefined);
    signal.throwIfAborted();
    if (batch.some(({ note }) => !current(note))) throw new Error("A note changed during indexing. Review the new estimate to resume.");
    const changed = new Map<string, SemanticNote>();
    batch.forEach(({ input, row }, i) => {
      const { start, end, headingPath } = input.passage;
      row.chunks.push({ start, end, headings: headingPath, vector: vectors[i], norm: vectorNorm(vectors[i]) });
      changed.set(row.id, row);
    });
    await commitSemanticBatch(meta, [...changed.values()]);
    done += batch.length;
    batch.length = 0;
    progress(done);
  };
  if (plan.removed.length) await commitSemanticBatch(meta, [], plan.removed);
  for (const { note, inputs, done } of plan.pending) {
    signal.throwIfAborted();
    if (!current(note)) throw new Error("The notes changed. Review the new estimate to resume.");
    const existing = before.notes.get(note.id);
    const row: SemanticNote = { space: meta.space, id: note.id, generation: meta.generation,
      updated: note.updated, signature: signatureOf(note), total: inputs.length,
      chunks: done && existing ? existing.chunks.slice(0, done) : [] };
    if (!inputs.length) await commitSemanticBatch(meta, [row]);
    for (const input of inputs.slice(done)) {
      batch.push({ row, input, note });
      if (batch.length >= EMBEDDING_PROVIDERS[config.provider].batch) await flush();
    }
  }
  await flush();
}

export type SemanticHit = { note: Note; passage: Passage; score: number };

/** Preserve three original lexical positions. The vector list fills, then any remaining lexical rows. */
export function cascade<T extends { note: Note }>(lexical: T[], semantic: SemanticHit[], limit: number): (T | SemanticHit)[] {
  const kept = lexical.slice(0, KEEP);
  const out: (T | SemanticHit)[] = [];
  const seen = new Set<string>();
  for (const row of [...kept, ...semantic, ...lexical.slice(KEEP)]) {
    if (out.length >= limit) break;
    if (seen.has(row.note.id)) continue;
    seen.add(row.note.id);
    out.push(row);
  }
  return out;
}

export function lexicalAnswerStrong(index: SearchIndex, query: string, lexical: Ranked[]): boolean {
  const first = lexical[0];
  if (!first?.why.includes("words")) return false;
  const terms = [...new Set(tokenize(query))];
  const matched = index.entries.get(first.note.id)?.terms;
  return terms.length > 0 && terms.every((term) => matched?.has(term));
}

export function vectorHits(query: Int8Array, snapshot: SemanticSnapshot, notes: Note[], exclude: Set<string>, limit: number, min: number): SemanticHit[] {
  const norm = vectorNorm(query);
  if (!norm || !snapshot.meta) return [];
  const hits: SemanticHit[] = [];
  for (const note of notes) {
    if (isDeleted(note) || exclude.has(note.id)) continue;
    const row = snapshot.notes.get(note.id);
    if (!isCurrent(row, note, snapshot.meta)) continue;
    let best: SemanticHit | undefined;
    for (const { vector, norm: size, start, end, headings } of row.chunks) {
      if (vector.length !== query.length || !size) continue;
      let dot = 0;
      for (let i = 0; i < query.length; i++) dot += query[i] * vector[i];
      const score = dot / (size * norm);
      if (score < min || (best && best.score >= score)) continue;
      // Don't re-cut the hit. Its quote and title resolve against the exact indexed offsets.
      best = { note, score, passage: { text: end > start ? indexableText(note.content).slice(start, end) : note.title, start, end, headingPath: headings } };
    }
    if (best) hits.push(best);
  }
  return hits.sort((a, b) => b.score - a.score || a.note.id.localeCompare(b.note.id)).slice(0, limit);
}

export type LookupSemantic = (q: string, lexical: { note: Note }[], limit: number, signal: AbortSignal) => Promise<SemanticHit[]>;
export async function lookupSemantic(snapshot: SemanticSnapshot, config: EmbeddingConfig, notes: Note[], q: string,
  lexical: { note: Note }[], limit: number, signal: AbortSignal): Promise<SemanticHit[]> {
  const meta = snapshot.meta;
  if (!meta || meta.provider !== config.provider || meta.model !== config.model || !config.apiKey.trim() || !q.trim() || q.length > QUERY_CHARS
    || !notes.some((note) => { const row = snapshot.notes.get(note.id); return !isDeleted(note) && isCurrent(row, note, meta) && row.chunks.length; })) return [];
  signal.throwIfAborted();
  refuseWrite();
  const enabled = await readSemanticMeta(meta.space);
  if (!enabled || enabled.approval !== meta.approval) return [];
  signal.throwIfAborted();
  refuseWrite();
  const [query] = await embed(config, [q.trim()], "query", signal);
  signal.throwIfAborted();
  if ((await readSemanticMeta(meta.space))?.approval !== meta.approval) return [];
  signal.throwIfAborted();
  return vectorHits(query, snapshot, notes, new Set(lexical.slice(0, KEEP).map(({ note }) => note.id)), limit, EMBEDDING_PROVIDERS[config.provider].minScore);
}
