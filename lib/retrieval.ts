import { Note, norm } from "./notes";
import { linkTargets } from "./links";
import { tagsIn } from "./tags";
import { indexableText } from "./index-text";
import { UNSPLIT, blocksOf } from "./blocks";
import { headingsIn } from "./headings";

/** Arabic letters have several spellings; both the words and the stopword list go through this, so a
 *  stopword written with a final ى or ة is still recognised after normalising. */
const normalise = (s: string) =>
  s.replace(/[\u064B-\u0652\u0640]/g, "").replace(/[أإآ]/g, "ا").replace(/ى/g, "ي").replace(/ة/g, "ه");

const STOP = new Set(
  "the a an and or of to in on for with is are was were be this that it as at by from i you we they my your what how why when where who which about do does did can will في من على الى إلى عن ان أن هو هي هذا هذه ده دي ايه إيه ما ماذا كيف لماذا مع او أو ثم كان"
    .split(" ")
    .map(normalise),
);

export function tokenize(s: string): string[] {
  const t = normalise(s.toLowerCase());
  return t.split(/[^\p{L}\p{N}]+/u)
    .map((w) => (w.length > 4 && w.startsWith("ال") ? w.slice(2) : w))
    .filter((w) => w.length > 1 && !STOP.has(w));
}

/** How much a note's title counts against one occurrence of the same word in its body. Unchanged from the
 *  ranking this file has always used: a note called "Budget" is about the budget even when the word is
 *  written once. */
const TITLE_WEIGHT = 4;

/** The reciprocal-rank-fusion constant. 60 is the value RETRIEVAL_DESIGN.md names, and it is what makes a
 *  list's first place worth about as much as its second and third together: no single signal can dominate
 *  the answer just because its numbers are larger. */
export const RRF_K = 60;

/** What the open note gets, as a fraction of one first place in a list. Small enough that it reorders
 *  neighbours and cannot lift a note the query never matched: a note has to be in a list to be ranked. */
const OPEN_NOTE_BOOST = 0.5 / (RRF_K + 1);

/** One note in the index: its term frequencies, its length, and the two structures the other signals read
 *  (its tags, and the titles it links to). */
export type IndexEntry = {
  note: Note;
  terms: Map<string, number>;
  len: number;
  tags: string[];
  targets: string[];
  updated: number;
};

/** The whole index. `df` and `totalLen` are maintained with the entries, so adding or removing one note is
 *  O(terms in that note) and never a rescan of the notebook. */
export type SearchIndex = {
  entries: Map<string, IndexEntry>;
  df: Map<string, number>;
  totalLen: number;
  builtAt: number;
  /** The note ids whose body was too large to tokenize whole (over `LARGE_NOTE_CHARS`). They stay in the
   *  notebook and stay findable by title; they are not searched by body, and the panel says so. */
  titleOnly: Set<string>;
};

export const emptyIndex = (): SearchIndex => ({
  entries: new Map(),
  df: new Map(),
  totalLen: 0,
  builtAt: 0,
  titleOnly: new Set(),
});

/** Above this, a note's body is not tokenized for the index: 200,000 characters is `LARGE_NOTE_CHARS` in
 *  lib/limits.ts, the size at which the reader itself stops rendering the whole note at once. Indexing it
 *  whole would spend the same second of blocking work on every build. */
const TITLE_ONLY_CHARS = 200_000;

function termsOf(note: Note): Map<string, number> {
  const tf = new Map<string, number>();
  const add = (w: string, n: number) => tf.set(w, (tf.get(w) || 0) + n);
  for (const w of tokenize(indexableText(note.content))) add(w, 1);
  for (const w of tokenize(note.title)) add(w, TITLE_WEIGHT);
  return tf;
}

export function addToIndex(index: SearchIndex, note: Note): SearchIndex {
  removeFromIndex(index, note.id);
  const body = note.content.length > TITLE_ONLY_CHARS;
  const tf = body ? new Map(tokenize(note.title).map((w) => [w, TITLE_WEIGHT] as [string, number])) : termsOf(note);
  let len = 0;
  tf.forEach((v) => (len += v));
  index.entries.set(note.id, {
    note,
    terms: tf,
    len,
    tags: tagsIn(note.content),
    targets: linkTargets(note.content).map(norm),
    updated: note.updated,
  });
  if (body) index.titleOnly.add(note.id);
  tf.forEach((_v, w) => index.df.set(w, (index.df.get(w) || 0) + 1));
  index.totalLen += len;
  return index;
}

export function removeFromIndex(index: SearchIndex, id: string): SearchIndex {
  const entry = index.entries.get(id);
  if (!entry) return index;
  entry.terms.forEach((_v, w) => {
    const n = (index.df.get(w) || 0) - 1;
    if (n > 0) index.df.set(w, n);
    else index.df.delete(w);
  });
  index.totalLen -= entry.len;
  index.entries.delete(id);
  index.titleOnly.delete(id);
  return index;
}

/** Builds an index over the given notes. Synchronous, and the honest way to use it is once per notebook;
 *  the panel uses `buildIndexInSlices` so a large notebook never freezes a frame. */
export function buildIndex(notes: Note[], now = Date.now()): SearchIndex {
  const index = emptyIndex();
  for (const note of notes) addToIndex(index, note);
  index.builtAt = now;
  return index;
}

/** The same build, in slices, yielding between them.
 *
 *  `yieldTo` is injectable so a test runs the whole build without a timer and asserts the same index the
 *  synchronous path produces. In the app it is a macrotask, which is what lets a phone draw a frame
 *  between slices instead of showing a frozen panel. */
export async function buildIndexInSlices(
  notes: Note[],
  options: { sliceSize?: number; now?: number; yieldTo?: () => Promise<void>; onProgress?: (done: number, total: number) => void } = {},
): Promise<SearchIndex> {
  const sliceSize = options.sliceSize ?? 200;
  const yieldTo = options.yieldTo ?? (() => new Promise<void>((resolve) => setTimeout(resolve, 0)));
  const index = emptyIndex();
  for (let i = 0; i < notes.length; i += sliceSize) {
    for (const note of notes.slice(i, i + sliceSize)) addToIndex(index, note);
    options.onProgress?.(Math.min(i + sliceSize, notes.length), notes.length);
    if (i + sliceSize < notes.length) await yieldTo();
  }
  index.builtAt = options.now ?? Date.now();
  return index;
}

export type Ranked = {
  note: Note;
  score: number;
  /** Which signals put this note here, strongest first. The panel does not show it; tests and the bench
   *  do, because a ranking nobody can explain is a ranking nobody can fix. */
  why: string[];
};

export type RankOptions = {
  /** The note on screen. It gets a small boost and it is what the link signals are measured from. */
  boostId?: string;
  limit?: number;
};

const idf = (df: number, N: number) => Math.log(1 + (N - df + 0.5) / (df + 0.5));

/** BM25 over the index, with the title folded in at index time (weight 4). */
function bm25(index: SearchIndex, query: string[]): Map<string, number> {
  const N = index.entries.size;
  const avg = index.totalLen / Math.max(1, N);
  const k1 = 1.4, b = 0.75;
  const out = new Map<string, number>();
  index.entries.forEach((entry, id) => {
    let s = 0;
    for (const w of query) {
      const f = entry.terms.get(w);
      if (!f) continue;
      s += idf(index.df.get(w) || 0, N) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * entry.len) / (avg || 1))));
    }
    if (s > 0) out.set(id, s);
  });
  return out;
}

/** The two signals that rank: the words in the note, and its structure (tags, and the links around the open
 *  note). Recency is not a third list. As a list it is not weaker than the others, it is exactly as strong,
 *  so a note that merely happened to be saved recently could cancel a note that actually holds the words. It
 *  is applied where it belongs, as the tie-break between equal scores, which is what "breaks a near-tie"
 *  means. */
const LIST_WEIGHTS: Record<string, number> = { words: 1, "tags/links": 0.8 };
/** Tags, and the note graph around the open note. A note that carries a tag the question names, that the
 *  open note links to, or that links to the open note, is about the question even when it never repeats the
 *  words. */
function structural(index: SearchIndex, query: string[], boostId?: string): Map<string, number> {
  const out = new Map<string, number>();
  const words = new Set(query);
  const openEntry = boostId ? index.entries.get(boostId) : undefined;
  const openTargets = new Set(openEntry?.targets ?? []);
  index.entries.forEach((entry, id) => {
    let s = 0;
    for (const tag of entry.tags) {
      // A tag matches when the question names it, with or without the "#" it is written with.
      if (words.has(normalise(tag).toLowerCase()) || query.includes(tag.toLowerCase())) s += 1;
    }
    if (openEntry && id !== boostId) {
      if (openTargets.has(norm(entry.note.title))) s += 1.5;
      if (entry.targets.includes(norm(openEntry.note.title))) s += 1.5;
      if (entry.targets.some((t) => openTargets.has(t))) s += 0.5;
    }
    if (s > 0) out.set(id, s);
  });
  return out;
}

/** Newest first. Only ever applied to notes the lexical or structural signals already selected.
 *
 *  The tie-break is the id, not the order the notes happen to sit in the map: two notes saved in the same
 *  millisecond are common after an import, and a list whose order depends on insertion makes the same
 *  question return two different rankings. */

/** Reciprocal rank fusion of the two lists, plus the open-note boost.
 *
 *  Fusion is by rank, not by score: BM25's numbers, a tag count and a date are not on one scale, and adding
 *  them means whichever happens to be largest decides. The rule that a note must appear in the lexical or
 *  structural list is what keeps the "3 most recent notes" fallback from creeping back in. */
export function rankWith(index: SearchIndex, query: string, opts: RankOptions = {}): Ranked[] {
  const q = Array.from(new Set(tokenize(query)));
  if (q.length === 0 || index.entries.size === 0) return [];
  const lexical = bm25(index, q);
  const structure = structural(index, q, opts.boostId);
  if (lexical.size === 0 && structure.size === 0) return [];

  const byScore = (m: Map<string, number>) => [...m.entries()]
    // Equal scores are ordered newest first, so recency is present in the rank each list contributes. Ordering
    // them by id alone would let the oldest of three equally good notes win a question every time, which is
    // the opposite of what a person expects from a notebook.
    .sort((a, b) => b[1] - a[1]
      || (index.entries.get(b[0])?.updated ?? 0) - (index.entries.get(a[0])?.updated ?? 0)
      || a[0].localeCompare(b[0]))
    .map(([id]) => id);
  const lists: { name: string; ids: string[] }[] = [
    { name: "words", ids: byScore(lexical) },
    { name: "tags/links", ids: byScore(structure) },
  ];

  const fused = new Map<string, { score: number; why: string[] }>();
  for (const list of lists) {
    const weight = LIST_WEIGHTS[list.name] ?? 1;
    list.ids.forEach((id, i) => {
      const at = fused.get(id) ?? { score: 0, why: [] };
      at.score += weight / (RRF_K + i + 1);
      at.why.push(list.name);
      fused.set(id, at);
    });
  }
  if (opts.boostId && fused.has(opts.boostId)) {
    const at = fused.get(opts.boostId)!;
    at.score += OPEN_NOTE_BOOST;
    at.why.unshift("open note");
  }

  const ranked = [...fused.entries()]
    .map(([id, v]) => ({ note: index.entries.get(id)!.note, score: v.score, why: v.why, updated: index.entries.get(id)!.updated }))
    // The tie-break is fixed so the same question returns the same order: score, then the newer note, then
    // the id. A ranking that reshuffles between two identical asks reads as randomness to the person using
    // it, and it makes every ranking test flaky.
    .sort((a, b) => b.score - a.score || b.updated - a.updated || a.note.id.localeCompare(b.note.id))
    .map(({ note, score, why }) => ({ note, score, why }));
  return ranked.slice(0, opts.limit ?? 6);
}

/** The one-shot form: build an index over these notes and rank. Kept because the panel, the assist sheet
 *  and the tests all ask one question about one array; the session index is what the panel uses after the
 *  first question. */
export function rank(notes: Note[], query: string, opts: RankOptions = {}): Ranked[] {
  return rankWith(buildIndex(notes), query, opts);
}

type Doc = { note: Note; tf: Map<string, number>; len: number };

function index(notes: Note[]) {
  const docs: Doc[] = notes.map((note) => {
    const tf = new Map<string, number>();
    const add = (w: string, n: number) => tf.set(w, (tf.get(w) || 0) + n);
    for (const w of tokenize(indexableText(note.content))) add(w, 1);
    for (const w of tokenize(note.title)) add(w, 4);
    let len = 0; tf.forEach((v) => (len += v));
    return { note, tf, len };
  });
  const df = new Map<string, number>();
  docs.forEach((d) => d.tf.forEach((_v, w) => df.set(w, (df.get(w) || 0) + 1)));
  const avg = docs.reduce((a, d) => a + d.len, 0) / Math.max(1, docs.length);
  return { docs, df, avg, N: docs.length };
}

/** Cosine similarity over TF-IDF vectors: which other notes are about the same things. */
export function related(notes: Note[], note: Note, limit = 5) {
  const { docs, df, N } = index(notes);
  const vec = (d: Doc) => { const v = new Map<string, number>(); d.tf.forEach((f, w) => v.set(w, (1 + Math.log(f)) * idf(df.get(w) || 0, N))); return v; };
  const me = docs.find((d) => d.note.id === note.id); if (!me) return [];
  const a = vec(me); const na = Math.sqrt([...a.values()].reduce((s, x) => s + x * x, 0)) || 1;
  const linked = new Set(linkTargets(note.content).map(norm));
  const out: { note: Note; score: number; shared: string[] }[] = [];
  for (const d of docs) {
    if (d.note.id === note.id || linked.has(norm(d.note.title))) continue;
    const bv = vec(d); let dot = 0; const shared: [string, number][] = [];
    a.forEach((x, w) => { const y = bv.get(w); if (y) { dot += x * y; shared.push([w, x * y]); } });
    const nb = Math.sqrt([...bv.values()].reduce((s, x) => s + x * x, 0)) || 1;
    const score = dot / (na * nb);
    if (score > 0.08) out.push({ note: d.note, score, shared: shared.sort((p, q2) => q2[1] - p[1]).slice(0, 3).map((x) => x[0]) });
  }
  return out.sort((x, y) => y.score - x.score).slice(0, limit);
}

/** One passage of a note: the words that answered, where they sit, and the headings they sit under. */
export type Passage = {
  text: string;
  headingPath: string[];
  start: number;
  end: number;
};

export type PassageOptions = {
  /** The most characters one passage may hold. */
  windowChars?: number;
  /** The most characters all passages of this note may hold together. */
  noteChars?: number;
  /** How many passages a note may contribute. */
  windows?: number;
};

/** The heading path above an offset: every heading the passage sits under, outermost first. */
function pathAt(headings: { text: string; level: number; offset: number }[], offset: number): string[] {
  const stack: { text: string; level: number }[] = [];
  for (const h of headings) {
    if (h.offset > offset) break;
    while (stack.length && stack[stack.length - 1].level >= h.level) stack.pop();
    stack.push({ text: h.text, level: h.level });
  }
  return stack.map((s) => s.text);
}

/** Shared offset/heading source for the original lexical windows and deterministic semantic windows. */
function passageBoundaries(content: string, windowChars: number) {
  const blocks = blocksOf(content);
  const unsplit = blocks.length === 1 && blocks[0].kind === UNSPLIT;
  const spans = unsplit
    ? [{ start: 0, end: Math.min(content.length, windowChars), kind: "raw" }]
    : blocks.filter((b) => content.slice(b.start, b.end).trim().length > 0);
  return { spans, headings: headingsIn(content), unsplit };
}

/** Fixed passage boundaries: unlike a lexical window, an indexed window cannot depend on the query.
 * A long block gets split at whitespace when possible. Offsets still refer to the original note.
 * The vector hit and the answer use this exact same passage, not a second lexical recut. */
export function indexedPassages(content: string, windowChars: number): Passage[] {
  if (windowChars < 2) throw new RangeError("An indexed passage needs room for a Unicode character.");
  const { spans, headings, unsplit } = passageBoundaries(content, windowChars);
  const windows = unsplit ? [{ start: 0, end: content.length, kind: "raw" }] : spans;
  const out: Passage[] = [];
  let start = -1, end = -1;
  const emit = () => {
    if (start < 0) return;
    const text = content.slice(start, end);
    if (text.trim()) out.push({ text, start, end, headingPath: pathAt(headings, start) });
    start = -1;
  };
  for (const block of windows) {
    if (block.kind === "heading" || (start >= 0 && block.end - start > windowChars)) emit();
    let from = block.start;
    while (block.end - from > windowChars) {
      let to = from + windowChars;
      const tail = content.slice(from, to).search(/\s(?=\S{0,100}$)/u);
      if (tail >= windowChars / 2) to = from + tail + 1;
      if (/[\uDC00-\uDFFF]/u.test(content[to])) to--; // Don't bisect a surrogate pair.
      start = from;
      end = to;
      emit();
      from = to;
    }
    if (from < block.end) {
      if (start < 0) start = from;
      end = block.end;
    }
  }
  emit();
  return out;
}

/** The passages of one note that answer a question.
 *
 *  Scoring stays at the note level (see `rankWith`); this is what gets injected. It cuts on block
 *  boundaries, never inside a word, keeps the heading path with each piece so the answer can say where it
 *  came from, and stops at the character caps rather than sending half a paragraph. A note too expensive to
 *  split (`blocksOf` refuses, or the note is over `LARGE_NOTE_CHARS`) contributes its beginning, which is
 *  what the panel can honestly claim to have read. */
export function passagesFor(note: Note, query: string, opts: PassageOptions = {}): Passage[] {
  const windowChars = opts.windowChars ?? 900;
  const noteChars = opts.noteChars ?? 1200;
  const windows = opts.windows ?? 2;
  const content = note.content;
  if (!content.trim()) return [];

  const masked = indexableText(content);
  const terms = Array.from(new Set(tokenize(query)));
  const countTerm = (text: string) => {
    if (terms.length === 0) return 0;
    const lower = text.toLowerCase();
    let hits = 0;
    for (const w of terms) {
      let at = lower.indexOf(w);
      while (at !== -1) { hits++; at = lower.indexOf(w, at + w.length); }
    }
    return hits;
  };

  const { spans, headings } = passageBoundaries(content, windowChars);
  const scored = spans.map((b) => {
    const raw = content.slice(b.start, b.end);
    const hits = countTerm(masked.slice(b.start, b.end));
    return { ...b, hits, density: hits / Math.sqrt(Math.max(1, raw.length)) };
  });

  const used = new Set<number>();
  const out: Passage[] = [];
  let budget = noteChars;
  /** Which block to build a passage around. A paragraph that holds the words beats a heading that does: the
   *  heading is where the section starts, not where it says anything, and a passage that is only a heading is
   *  a citation nobody can read. Blocks with no hit come last, so a note whose only match is its title still
   *  contributes its opening. */
  const pickOrder = (b: { hits: number; density: number; start: number; kind: string }) =>
    (b.hits > 0 && b.kind !== "heading" ? 0 : b.hits > 0 ? 1 : 2);
  for (let w = 0; w < windows; w++) {
    const best = scored
      .map((b, i) => ({ b, i }))
      .filter(({ i }) => !used.has(i))
      .sort((x, y) => pickOrder(x.b) - pickOrder(y.b) || y.b.density - x.b.density || x.b.start - y.b.start)[0];
    // With no query term in the note at all, the first window is still the honest answer: it is the part of
    // the note the reader would have looked at.
    if (!best || (best.b.hits === 0 && w > 0)) break;
    let start = best.b.start;
    let end = best.b.end;
    used.add(best.i);
    // A passage that starts at a paragraph without the heading above it is a passage the model cannot place,
    // and a passage that runs on into the next heading is two sections pretending to be one. So the heading
    // directly above is taken in, growth stops at every heading, and nothing is absorbed from another section.
    const above = best.i - 1;
    if (best.b.kind !== "heading" && above >= 0 && !used.has(above) && scored[above].kind === "heading") {
      start = scored[above].start;
      used.add(above);
    }
    const cap = () => Math.min(windowChars, budget);
    for (let i = best.i + 1; i < scored.length && !used.has(i) && scored[i].kind !== "heading"; i++) {
      if (scored[i].end - start > cap()) break;
      end = Math.max(end, scored[i].end);
      used.add(i);
    }
    for (let i = best.i - 1; i >= 0 && !used.has(i) && scored[i].kind !== "heading"; i--) {
      if (end - scored[i].start > cap()) break;
      start = Math.min(start, scored[i].start);
      used.add(i);
    }
    if (end - start > budget) end = start + budget;
    const text = content.slice(start, end);
    if (!text.trim()) break;
    out.push({ text, headingPath: pathAt(headings, start), start, end });
    budget -= text.length;
    if (budget <= 0) break;
  }
  return out;
}

export function noteBlock(n: Note, max = 1800) {
  const body = n.content.length > max ? n.content.slice(0, max) + "\n[…truncated]" : n.content;
  return `<note title="${n.title.replace(/"/g, "'")}">\n${body}\n</note>`;
}
