import { describe, expect, it } from "vitest";
import { evidenceFor, hiddenCalibration, hiddenPairs, pairKey, poolNoteVectors, readyNotes } from "./hidden-links";
import { signatureOf } from "./semantic";
import type { Note } from "./notes";
import type { SemanticSnapshot } from "./semantic-store";

const meta = { space: "notes", id: "" as const, generation: "g1", approval: "ok", indexed: true as const, provider: "openai" as const, model: "offline-e5" };

const note = (id: string, content: string, extra: Partial<Note> = {}): Note =>
  ({ id, title: id, folder: "", content, created: 1, updated: 1, ...extra }) as Note;

/** A row as the indexer would have written it for this note, with one chunk per vector given. */
function row(n: Note, vectors: number[][], headings: string[][] = []) {
  return {
    space: "notes",
    id: n.id,
    generation: meta.generation,
    updated: n.updated,
    signature: signatureOf(n),
    total: vectors.length,
    chunks: vectors.map((vector, i) => {
      const ints = Int8Array.from(vector);
      let norm = 0;
      for (const v of ints) norm += v * v;
      return { start: 0, end: n.content.length, headings: headings[i] ?? [], vector: ints, norm: Math.sqrt(norm) };
    }),
  };
}

const snapshot = (rows: ReturnType<typeof row>[]): SemanticSnapshot => ({
  meta,
  notes: new Map(rows.map((r) => [r.id, r])),
});

/** Two dimensions is enough to say "these point the same way" without a model. */
const EAST = [100, 0];
const NORTH = [0, 100];
const NEAR_EAST = [95, 31];

describe("hidden links", () => {
  it("pools a note's chunks into one unit vector, so a long note's later half counts", () => {
    const pooled = poolNoteVectors([Int8Array.from(EAST), Int8Array.from(EAST)])!;
    expect(pooled[0]).toBeCloseTo(1, 5);
    expect(pooled[1]).toBeCloseTo(0, 5);
    // one chunk east and one north is neither: the mean points north-east
    const mixed = poolNoteVectors([Int8Array.from(EAST), Int8Array.from(NORTH)])!;
    expect(mixed[0]).toBeCloseTo(Math.SQRT1_2, 5);
    expect(mixed[1]).toBeCloseTo(Math.SQRT1_2, 5);
  });

  it("links the two notes that point the same way and not the one that does not", () => {
    const a = note("a", "bread and salt");
    const b = note("b", "flour and water");
    const c = note("c", "compilers and registers");
    const pairs = hiddenPairs(snapshot([row(a, [EAST]), row(b, [NEAR_EAST]), row(c, [NORTH])]), [a, b, c], { min: 0.7 });
    expect(pairs.map((p) => [p.a, p.b])).toEqual([["a", "b"]]);
    expect(pairs[0].score).toBeGreaterThan(0.9);
  });

  it("reports a pair once, whichever side found it, with the ids in a stable order", () => {
    const a = note("a", "x");
    const b = note("b", "y");
    const pairs = hiddenPairs(snapshot([row(a, [EAST]), row(b, [EAST])]), [a, b], { min: 0.7 });
    expect(pairs).toHaveLength(1);
    expect([pairs[0].a, pairs[0].b]).toEqual(["a", "b"]);
    expect(pairKey("b", "a")).toBe(pairKey("a", "b"));
  });

  it("keeps no more than topK partners for one note", () => {
    const hub = note("hub", "hub");
    const spokes = ["s1", "s2", "s3", "s4"].map((id) => note(id, id));
    const rows = [row(hub, [EAST]), ...spokes.map((s) => row(s, [EAST]))];
    const pairs = hiddenPairs(snapshot(rows), [hub, ...spokes], { min: 0.7, topK: 2 });
    const fromHub = pairs.filter((p) => p.a === "hub" || p.b === "hub");
    expect(fromHub.length).toBe(2);
  });

  it("leaves out a deleted note, and a bookmark is not special: its page text is its content", () => {
    const gone = note("gone", "x", { deletedAt: 5 });
    const book = note("book", "the page it clipped", { folder: "Bookmarks" });
    const other = note("other", "y");
    const rows = [row(gone, [EAST]), row(book, [EAST]), row(other, [EAST])];
    const pairs = hiddenPairs(snapshot(rows), [gone, book, other], { min: 0.7 });
    expect(pairs.map((p) => [p.a, p.b])).toEqual([["book", "other"]]);
  });

  it("clears the link when a note has been edited since it was indexed", () => {
    const a = note("a", "before");
    const b = note("b", "y");
    const rows = [row(a, [EAST]), row(b, [EAST])];
    expect(hiddenPairs(snapshot(rows), [a, b], { min: 0.7 })).toHaveLength(1);
    // the person edits the note: its signature no longer matches the row, so the pair goes
    const edited = { ...a, content: "after", updated: 2 } as Note;
    expect(readyNotes(snapshot(rows), [edited, b])).toHaveLength(1);
    expect(hiddenPairs(snapshot(rows), [edited, b], { min: 0.7 })).toEqual([]);
  });

  it("says nothing at all when semantic search was never approved for the space", () => {
    const a = note("a", "x");
    const b = note("b", "y");
    expect(hiddenPairs({ meta: null, notes: new Map() }, [a, b])).toEqual([]);
  });

  it("draws nothing for a provider whose threshold was never measured", () => {
    const a = note("a", "x");
    const b = note("b", "y");
    const rows = [row(a, [EAST]), row(b, [EAST])];
    // Identical vectors: the arithmetic would link these. The refusal is about the measurement, not the data.
    const hosted = { ...snapshot(rows).meta!, provider: "gemini" as const, model: "gemini-embedding-001" };
    expect(hiddenPairs({ meta: hosted, notes: snapshot(rows).notes }, [a, b])).toEqual([]);
    const verdict = hiddenCalibration(hosted);
    expect(verdict.ok).toBe(false);
    expect(verdict.ok ? "" : verdict.reason).toContain("gemini-embedding-001");
  });

  it("links the same pair once its model has a measured threshold", () => {
    const a = note("a", "x");
    const b = note("b", "y");
    const rows = [row(a, [EAST]), row(b, [EAST])];
    const measured = { ...snapshot(rows).meta!, model: "offline-e5" };
    expect(hiddenPairs({ meta: measured, notes: snapshot(rows).notes }, [a, b])).toHaveLength(1);
  });
});

describe("what the modal shows", () => {
  it("names the words two texts share, and shows the passages the link pointed at", () => {
    const a = note("a", "sourdough starter feeding schedule for the week");
    const b = note("b", "sourdough starter feeding schedule notes");
    const rows = [row(a, [EAST], [["Starter"]]), row(b, [EAST], [["Starter"]])];
    const [pair] = hiddenPairs(snapshot(rows), [a, b], { min: 0.7 });
    const evidence = evidenceFor(pair, [a, b]);
    expect(evidence.shared.length).toBeGreaterThan(0);
    expect(evidence.shared).toContain("sourdough");
    expect(evidence.aText).toBe("sourdough starter feeding schedule for the week");
    expect(evidence.bText).toBe("sourdough starter feeding schedule notes");
  });

  it("says nothing it cannot show when the two texts share no words at all", () => {
    const a = note("a", "flour water salt");
    const b = note("b", "registers and opcodes");
    const rows = [row(a, [EAST]), row(b, [EAST])];
    const [pair] = hiddenPairs(snapshot(rows), [a, b], { min: 0.7 });
    const evidence = evidenceFor(pair, [a, b]);
    expect(evidence.shared).toEqual([]);
    expect(evidence.aText).toBe("flour water salt");
    expect(evidence.bText).toBe("registers and opcodes");
  });
});
