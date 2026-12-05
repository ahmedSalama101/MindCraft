import { Note, norm } from "./notes";
import { linkTargets } from "./links";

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

type Doc = { note: Note; tf: Map<string, number>; len: number };

function index(notes: Note[]) {
  const docs: Doc[] = notes.map((note) => {
    const tf = new Map<string, number>();
    const add = (w: string, n: number) => tf.set(w, (tf.get(w) || 0) + n);
    for (const w of tokenize(note.content)) add(w, 1);
    for (const w of tokenize(note.title)) add(w, 4);
    let len = 0; tf.forEach((v) => (len += v));
    return { note, tf, len };
  });
  const df = new Map<string, number>();
  docs.forEach((d) => d.tf.forEach((_v, w) => df.set(w, (df.get(w) || 0) + 1)));
  const avg = docs.reduce((a, d) => a + d.len, 0) / Math.max(1, docs.length);
  return { docs, df, avg, N: docs.length };
}

const idf = (df: number, N: number) => Math.log(1 + (N - df + 0.5) / (df + 0.5));

/** BM25 over titles (boosted) and content. Fully local. */
export function rank(notes: Note[], query: string, opts: { boostId?: string; limit?: number } = {}) {
  const { docs, df, avg, N } = index(notes);
  const q = Array.from(new Set(tokenize(query)));
  const k1 = 1.4, b = 0.75;
  const scored = docs.map((d) => {
    let s = 0;
    for (const w of q) {
      const f = d.tf.get(w); if (!f) continue;
      s += idf(df.get(w) || 0, N) * ((f * (k1 + 1)) / (f + k1 * (1 - b + (b * d.len) / (avg || 1))));
    }
    if (s > 0 && d.note.id === opts.boostId) s *= 1.3;
    return { note: d.note, score: s };
  }).filter((x) => x.score > 0).sort((a, b2) => b2.score - a.score);
  return scored.slice(0, opts.limit ?? 6);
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

export function noteBlock(n: Note, max = 1800) {
  const body = n.content.length > max ? n.content.slice(0, max) + "\n[…truncated]" : n.content;
  return `<note title="${n.title.replace(/"/g, "'")}">\n${body}\n</note>`;
}
