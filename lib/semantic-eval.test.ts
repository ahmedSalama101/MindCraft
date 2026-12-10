import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import corpus from "../docs/semantic-eval-corpus.json";
import { quantize } from "./embedding-providers";
import type { Note } from "./notes";
import { buildIndex, rankWith } from "./retrieval";
import { runSearch } from "./search";
import { cascade, lexicalAnswerStrong, noteInputs, signatureOf, vectorHits, vectorNorm } from "./semantic";
import type { SemanticNote, SemanticSnapshot } from "./semantic-store";

const python = process.env.MINDCRAFT_EVAL_PYTHON;
const model = process.env.MINDCRAFT_EVAL_MODEL;
const suite = python && model ? describe : describe.skip;

suite("offline multilingual semantic evaluation (optional)", () => {
  it("measures the actual app cascade with real E5 vectors on fixed synthetic notes", () => {
    const notes: Note[] = corpus.notes.map((n) => ({ ...n, folder: "", created: 1, updated: 1 }));
    const inputs = notes.map(noteInputs);
    const texts = [...inputs.flatMap((list) => list.map((i) => `passage: ${i.text}`)), ...corpus.queries.map(({ q }) => `query: ${q}`)];
    const run = spawnSync(python!, ["scripts/semantic-eval.py", model!], { input: JSON.stringify(texts), encoding: "utf8", maxBuffer: 32 << 20 });
    if (run.status !== 0) throw new Error(run.error?.message || run.stderr);
    const vectors = (JSON.parse(run.stdout) as number[][]).map(quantize);
    const generation = "eval";
    let nextVector = 0;
    const snapshots = new Map<string, SemanticNote>();
    notes.forEach((n, i) => {
      const chunks = inputs[i].map(({ passage }) => {
        const vector = vectors[nextVector++];
        return { start: passage.start, end: passage.end, headings: passage.headingPath, vector, norm: vectorNorm(vector) };
      });
      snapshots.set(n.id, { space: "eval", id: n.id, generation, updated: n.updated, signature: signatureOf(n), total: chunks.length, chunks });
    });
    const snapshot: SemanticSnapshot = { notes: snapshots, meta: { space: "eval", id: "", generation, approval: "offline", provider: "gemini", model: "offline-e5" } };
    const index = buildIndex(notes);
    const rows = corpus.queries.map(({ q, want, language }) => {
      const query = vectors[nextVector++];
      const lexical = runSearch(notes, q).map((note) => ({ note }));
      const ai = rankWith(index, q, { limit: 6 });
      const searchCalled = lexical.length < 3;
      const aiCalled = !lexicalAnswerStrong(index, q, ai);
      const found = (rows: { note: Note }[]) => rows.findIndex(({ note }) => note.id === want) + 1;
      // E5 similarities occupy a high/narrow band. Do not use this threshold for the hosted providers.
      const retrieve = (rows: { note: Note }[]) => vectorHits(query, snapshot, notes, new Set(rows.slice(0, 3).map(({ note }) => note.id)), 20, 0.72);
      const addedSearch = searchCalled ? cascade(lexical, retrieve(lexical), 50) : lexical;
      const addedAI = aiCalled ? cascade(ai, retrieve(ai), 6) : ai;
      expect(addedSearch.slice(0, Math.min(3, lexical.length))).toEqual(lexical.slice(0, 3));
      expect(addedAI.slice(0, Math.min(3, ai.length))).toEqual(ai.slice(0, 3));
      return { language, q, want, word: found(lexical), semantic: found(addedSearch), ai: found(ai), aiSemantic: found(addedAI), searchCalled, aiCalled };
    });
    const measure = (values: number[]) => ({
      rank1: values.filter((r) => r === 1).length,
      recall3: values.filter((r) => r > 0 && r <= 3).length,
      recall6: values.filter((r) => r > 0 && r <= 6).length,
      mrr6: Number((values.reduce((sum, r) => sum + (r > 0 && r <= 6 ? 1 / r : 0), 0) / values.length).toFixed(3)),
    });
    console.log(JSON.stringify({ notes: notes.length, chunks: [...snapshots.values()].reduce((n, row) => n + row.total, 0),
      metrics: ["All", "Arabic", "Mixed"].map((lang) => {
        const subset = rows.filter((row) => lang === "All" || row.language === lang);
        return { lang, count: subset.length, word: measure(subset.map((r) => r.word)), semantic: measure(subset.map((r) => r.semantic)),
          ai: measure(subset.map((r) => r.ai)), aiSemantic: measure(subset.map((r) => r.aiSemantic)),
          searchCalls: subset.filter((r) => r.searchCalled).length, aiCalls: subset.filter((r) => r.aiCalled).length };
      }), rows }, null, 2));
    expect(rows).toHaveLength(20);
  }, 60_000);
});
