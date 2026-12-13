/** The links a note's meaning implies but its text never wrote.
 *
 *  A note's chunks are already embedded (lib/semantic-store.ts), so this is arithmetic over vectors that
 *  are on the device: no network call, no provider key, nothing new stored. Each note - a bookmark
 *  included, because a bookmark's content is the page it clipped - is pooled into one unit vector, and two
 *  notes are linked when those vectors are close enough.
 *
 *  What comes back is deliberately small: the best few pairs per note and the two passages that carried the
 *  score. A link is a suggestion, so the modal that opens on one can show the evidence rather than a story
 *  about the evidence.
 */
import { indexableText } from "./index-text";
import { isDeleted, type Note } from "./notes";
import { related } from "./retrieval";
import { isCurrent, vectorNorm } from "./semantic";
import type { SemanticMeta, SemanticSnapshot } from "./semantic-store";

/** A passage of a note, as the index recorded it: offsets into the note's indexable text. */
export type LinkPassage = { start: number; end: number; headings: string[] };

export type HiddenPair = {
  /** The two notes, in a stable order: `a` sorts before `b`, so a pair is never reported twice. */
  a: string;
  b: string;
  /** Cosine of the two pooled vectors, 0 to 1. */
  score: number;
  /** The chunk from each side that matched best: what the modal shows as the reason. */
  aPassage: LinkPassage;
  bPassage: LinkPassage;
};

export type HiddenOptions = {
  /** How many links one note may carry. Three keeps a suggested graph readable; a note in twenty pairs
   *  says nothing about itself. */
  topK?: number;
  /** An explicit line to draw at, for a measurement that is deciding what the line should be. The app does
   *  not pass one: it uses the threshold measured for its own model (HIDDEN_MEASURED) or draws nothing. */
  min?: number;
  /** A cap on the whole picture, so a large space cannot ask the canvas for tens of thousands of lines. */
  maxPairs?: number;
  /** Thresholds measured on this device, by this person, for the models they actually use. */
  measured?: Record<string, number>;
};

export const HIDDEN_DEFAULTS = { topK: 3, maxPairs: 600 };

/** The thresholds that were actually measured, by model, and only those. One row, and it is the row
 *  lib/hidden-links-calibration.test.ts produced: E5, run locally. A provider with no row has no number, and
 *  this feature does not borrow one - a link drawn on a threshold nobody measured is an invented link, and an
 *  invented link costs more trust than a missing one. A row is added by measuring, never by assuming. */
export const HIDDEN_MEASURED: Record<string, number> = { "offline-e5": 0.83, "gemini-embedding-2": 0.8 };

export type HiddenCalibration = { ok: true; min: number } | { ok: false; reason: string };

/** What the graph says about hidden links above itself.
 *
 *  An empty line is a dead end: "nothing found" and "not working" look the same, and the person is left to
 *  guess which one they are looking at. So the count is always said, in words, whenever the feature is on and
 *  there is nothing else to report. */
/** What the graph says when the feature is switched off.
 *
 *  It used to say nothing at all, so the feature did not exist on a fresh browser: the one place it lives was
 *  empty, and "off" was indistinguishable from "not built". The switch is offered here, in place, so the
 *  capability is discoverable without hunting through settings. */
export const HIDDEN_OFF_LINE = "Hidden links are off. Turn them on to see the connections your notes imply.";

export function hiddenLine(pairs: number, reason: string): string {
  if (reason) return reason;
  if (pairs === 0) return "Hidden links: none found in these notes yet. Add a few notes on the same subject and they will appear here.";
  return `Hidden links: ${pairs.toLocaleString()} ${pairs === 1 ? "pair" : "pairs"}. Tap a blue line to see why.`;
}

/** Whether this space's vectors can carry links at all, and the line to draw them at when they can. The reason
 *  is written for a person: it is what the surface says instead of drawing edges. */
export function hiddenCalibration(meta: SemanticMeta | null, measured: Record<string, number> = {}): HiddenCalibration {
  if (!meta) return { ok: false, reason: "Hidden links need an index before anything can be measured." };
  // A number measured on this device comes first: it was measured on the vectors this space actually holds.
  const own = measured[`${meta.provider}:${meta.model}`];
  const min = own ?? HIDDEN_MEASURED[meta.model];
  if (min === undefined) {
    return { ok: false, reason: `Hidden links have not been measured for ${meta.provider} ${meta.model} yet.` };
  }
  return { ok: true, min };
}

/** One unit vector per note: the mean of its chunk vectors, pooled per dimension and normalized.
 *  Pooling rather than taking the first chunk is what makes a long note's second half count. */
function pooled(vectors: Int8Array[]): Float32Array | null {
  const dims = vectors[0]?.length ?? 0;
  if (!dims) return null;
  const sum = new Float32Array(dims);
  let used = 0;
  for (const vector of vectors) {
    if (vector.length !== dims) continue;
    for (let i = 0; i < dims; i += 1) sum[i] += vector[i];
    used += 1;
  }
  if (!used) return null;
  for (let i = 0; i < dims; i += 1) sum[i] /= used;
  let norm = 0;
  for (let i = 0; i < dims; i += 1) norm += sum[i] * sum[i];
  if (!norm) return null;
  const scale = 1 / Math.sqrt(norm);
  for (let i = 0; i < dims; i += 1) sum[i] *= scale;
  return sum;
}

type Ready = { id: string; vector: Float32Array };

/** The notes that can take part: not deleted, still matching the index, and holding at least one vector. */
export function readyNotes(snapshot: SemanticSnapshot, notes: Note[]): Ready[] {
  const meta = snapshot.meta;
  if (!meta) return [];
  const out: Ready[] = [];
  for (const note of notes) {
    if (isDeleted(note)) continue;
    const row = snapshot.notes.get(note.id);
    if (!isCurrent(row, note, meta)) continue;
    const vector = pooled(row.chunks.map((chunk) => chunk.vector));
    if (vector) out.push({ id: note.id, vector });
  }
  // A stable order, so two runs over the same data produce the same pairs in the same order.
  return out.sort((x, y) => x.id.localeCompare(y.id));
}

/** The best chunk of `row` against a pooled vector, which is the passage the modal shows. */
function bestChunk(snapshot: SemanticSnapshot, id: string, other: Float32Array): LinkPassage | null {
  const row = snapshot.notes.get(id);
  if (!row) return null;
  let best: LinkPassage | null = null;
  let bestScore = -Infinity;
  for (const chunk of row.chunks) {
    if (chunk.vector.length !== other.length || !chunk.norm) continue;
    let dot = 0;
    for (let i = 0; i < other.length; i += 1) dot += other[i] * chunk.vector[i];
    const score = dot / chunk.norm;
    if (score <= bestScore) continue;
    bestScore = score;
    best = { start: chunk.start, end: chunk.end, headings: chunk.headings };
  }
  return best;
}

/**
 * The pairs a space's notes imply, best first.
 *
 * O(n^2) in the number of notes, which is why it is called from a worker and cached per index generation
 * rather than from a render: at his size it is instant, and at 2,000 notes it is one long pass, not a
 * stutter in the middle of a pan.
 */
export function hiddenPairs(snapshot: SemanticSnapshot, notes: Note[], options: HiddenOptions = {}): HiddenPair[] {
  // Refusing is the whole point of the calibration: a threshold belongs to the model it was measured on, so a
  // provider with no measurement gets no links rather than another model's number.
  const calibration = hiddenCalibration(snapshot.meta, options.measured);
  if (!calibration.ok) return [];
  const { topK, maxPairs } = { ...HIDDEN_DEFAULTS, ...options };
  const min = options.min ?? calibration.min;
  const ready = readyNotes(snapshot, notes);
  if (ready.length < 2) return [];
  const byId = new Map(ready.map((r) => [r.id, r]));
  // Every pair above the threshold, best first, then taken greedily while both ends still have room. A
  // pair is a suggestion, and the thing that makes suggestions unreadable is one note in fifteen of them,
  // so the limit is enforced on the picture rather than per side: each note ends with at most `topK`.
  const candidates: { a: string; b: string; score: number }[] = [];
  for (let i = 0; i < ready.length; i += 1) {
    const a = ready[i];
    for (let j = i + 1; j < ready.length; j += 1) {
      const b = ready[j];
      let dot = 0;
      for (let k = 0; k < a.vector.length; k += 1) dot += a.vector[k] * b.vector[k];
      // `dot` is already a cosine: both vectors are unit length.
      if (dot >= min) candidates.push({ a: a.id, b: b.id, score: dot });
    }
  }
  candidates.sort((x, y) => y.score - x.score || x.a.localeCompare(y.a) || x.b.localeCompare(y.b));
  const used = new Map<string, number>();
  const pairs: HiddenPair[] = [];
  for (const { a, b, score } of candidates) {
    if (pairs.length >= maxPairs) break;
    if ((used.get(a) ?? 0) >= topK || (used.get(b) ?? 0) >= topK) continue;
    const aPassage = bestChunk(snapshot, a, byId.get(b)!.vector);
    const bPassage = bestChunk(snapshot, b, byId.get(a)!.vector);
    if (!aPassage || !bPassage) continue;
    used.set(a, (used.get(a) ?? 0) + 1);
    used.set(b, (used.get(b) ?? 0) + 1);
    pairs.push({ a, b, score, aPassage, bPassage });
  }
  return pairs;
}

/** The passage a link pointed at, as the modal shows it: the note's own words, with the runs of whitespace
 *  the mask leaves behind collapsed, and the note's title when the passage is the whole note. */
function passageText(note: Note, passage: LinkPassage): string {
  const text = indexableText(note.content);
  const body = passage.end > passage.start ? text.slice(passage.start, passage.end) : note.title;
  return body.replace(/\s+/g, " ").trim();
}

export type LinkEvidence = {
  /** The words the two texts share, strongest first, from the lexical pass this app already has. Empty
   *  when the connection is one only the vectors can see - which is the case the feature exists for. */
  shared: string[];
  aText: string;
  bText: string;
};

/** What the modal shows for one pair. The shared words come from lib/retrieval.ts rather than from a second
 *  implementation, so the modal can never claim a sameness the text does not support. */
export function evidenceFor(pair: HiddenPair, notes: Note[]): LinkEvidence {
  const a = notes.find((note) => note.id === pair.a);
  const b = notes.find((note) => note.id === pair.b);
  if (!a || !b) return { shared: [], aText: "", bText: "" };
  const lexical = related(notes, a, notes.length).find((row) => row.note.id === b.id);
  return { shared: lexical?.shared ?? [], aText: passageText(a, pair.aPassage), bText: passageText(b, pair.bPassage) };
}

/** The pair's key, for the graph to match a click back to the link it drew. */
export const pairKey = (a: string, b: string) => (a < b ? `${a}\u0000${b}` : `${b}\u0000${a}`);

/** Exported for the tests that pin the pooling rule: a note's vector is the mean of its chunks. */
export const poolNoteVectors = pooled;
export const normOf = vectorNorm;
