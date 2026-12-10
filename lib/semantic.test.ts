import { afterEach, describe, expect, it, vi } from "vitest";
import { EMBEDDING_PROVIDERS, embed, quantize, type EmbeddingConfig } from "./embedding-providers";
import { approveSemantic, clearSemantic, countSemanticRows, readSemantic } from "./semantic-store";
import { buildSemantic, cascade, lexicalAnswerStrong, lookupSemantic, noteInputs, planIndex, semanticStatus, vectorHits } from "./semantic";
import { planFromRanked } from "./answer";
import { buildIndex, rankWith } from "./retrieval";
import type { Note } from "./notes";

const note = (id: string, content: string, updated = 1): Note => ({ id, title: `عنوان ${id}`, content, folder: "", created: 1, updated });
const config: EmbeddingConfig = { provider: "gemini", model: EMBEDDING_PROVIDERS.gemini.model, apiKey: "fixture" };
const response = (count: number) => Response.json({ embeddings: Array.from({ length: count }, () => ({ values: [1, ...Array<number>(767).fill(0)] })) });
const batchLength = (body: BodyInit | null | undefined) => JSON.parse(String(body)).requests.length as number;

afterEach(async () => { vi.unstubAllGlobals(); await clearSemantic(); });

async function build(space: string, notes: Note[], signal = new AbortController().signal, progress = vi.fn()) {
  const before = await readSemantic(space);
  const plan = planIndex(notes, before, config);
  const meta = await approveSemantic(space, config, false, before.meta?.approval ?? null);
  await buildSemantic({ plan, before, meta, config, signal, current: () => true, progress });
  return plan;
}

describe("explicit semantic indexing", () => {
  it("stores typed vectors, ignores unchanged notes and never sends hidden metadata, or trash", async () => {
    const fetch = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe(EMBEDDING_PROVIDERS.gemini.endpoint);
      const body = String(init.body);
      expect(body).not.toContain("secret");
      expect(body).not.toContain("trashed text");
      expect(init.headers).toMatchObject({ "x-goog-api-key": "fixture" });
      expect(url).not.toContain("fixture");
      return response(batchLength(init.body));
    });
    vi.stubGlobal("fetch", fetch);
    const n = note("a", "---\nFoo: secret-frontmatter\n---\n# اجتماعات\n\nالبدء صباح الأحد %%secret-comment%%");
    const b = note("b", "# Token refresh\n\nصلاحية المفتاح ساعة واحدة.");
    const trash = { ...note("c", "trashed text"), deletedAt: 1 };
    await build("work", [n, b, trash]);
    const saved = await readSemantic("work");
    expect(saved.meta?.apiKey).toBeUndefined();
    expect(Object.prototype.toString.call(saved.notes.get("a")?.chunks[0].vector)).toBe("[object Int8Array]");
    expect(saved.notes.has("c")).toBe(false);
    expect((await readSemantic("home")).meta).toBeNull();
    expect(fetch).toHaveBeenCalledTimes(1);
    expect((await build("work", [n, b, trash])).total).toBe(0);
    expect(fetch).toHaveBeenCalledTimes(1);
    const updated = { ...n, updated: 2, content: "# مواعيد\n\nالبدء يوم الثلاثاء." };
    expect(semanticStatus(saved, [updated, b])).toMatchObject({ complete: 1, pending: 1 });
    expect((await build("work", [updated, b])).pending.map(({ note }) => note.id)).toEqual(["a"]);
    expect(fetch).toHaveBeenCalledTimes(2);
    expect((await build("work", [updated])).removed).toEqual(["b"]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("checks for an index, active notes and fresh approval before sending a query", async () => {
    const fetch = vi.fn(async (_url: string, init: RequestInit) => response(batchLength(init.body)));
    vi.stubGlobal("fetch", fetch);
    const a = note("a", "## السفر\n\nالمغادرة غداً.");
    const signal = new AbortController().signal;
    const look = (snapshot: Awaited<ReturnType<typeof readSemantic>>, notes: Note[]) => lookupSemantic(snapshot, config, notes, "ميعاد الرحلة", [], 4, signal);
    expect(await look(await readSemantic("not-indexed"), [a])).toEqual([]);
    expect(fetch).not.toHaveBeenCalled();
    await build("work", [a]);
    const old = await readSemantic("work");
    expect(await look(old, [{ ...a, content: "same timestamp, different text" }])).toEqual([]);
    expect(await look(old, [{ ...a, deletedAt: 2 }])).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(1);
    const hits = await look(old, [a]);
    expect(hits[0].passage.headingPath).toEqual(["السفر"]);
    expect(hits[0].passage.text).toContain("المغادرة غداً");
    expect(fetch).toHaveBeenCalledTimes(2);
    await clearSemantic("work");
    expect(await countSemanticRows()).toBe(0);
    expect(await look(old, [a])).toEqual([]);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it("resumes a partial note from its committed batch and sends no duplicates", async () => {
    const n = note("long", Array.from({ length: 22 }, (_, i) => `## قسم ${i}\n\nالنص رقم ${i}`).join("\n\n"));
    const fetch = vi.fn(async (_url: string, init: RequestInit) => response(batchLength(init.body)));
    vi.stubGlobal("fetch", fetch);
    const ctl = new AbortController();
    await expect(build("partial", [n], ctl.signal, vi.fn(() => ctl.abort()))).rejects.toMatchObject({ name: "AbortError" });
    expect((await readSemantic("partial")).notes.get("long")?.chunks).toHaveLength(16);
    expect((await build("partial", [n])).total).toBe(6);
    expect(fetch.mock.calls.map(([, init]) => batchLength(init.body))).toEqual([16, 6]);
    expect(semanticStatus(await readSemantic("partial"), [n])).toEqual({ complete: 1, pending: 0, chunks: 22 });
  });
});

it("preserves the lexical top three, then uses the exact vector passage as the citation", async () => {
  const a = note("a", "# Topic\n\nFirst fictional text.\n\n## قرار الخطة\n\nنسخة التقارير عند التاسعة.");
  const others = [note("1", "pizza"), note("2", "pizza"), note("3", "pizza"), note("4", "pizza")];
  const index = buildIndex(others);
  const rank = rankWith(index, "pizza");
  expect(lexicalAnswerStrong(index, "pizza", rank)).toBe(true);
  expect(lexicalAnswerStrong(index, "pizza on thursday", rank)).toBe(false);
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit) => {
    const requests: { content: { parts: { text: string }[] } }[] = JSON.parse(String(init.body)).requests;
    return Response.json({ embeddings: requests.map(({ content }) => ({ values: content.parts[0].text.includes("نسخة")
      ? [1, 0, ...Array<number>(766).fill(0)] : [0, 1, ...Array<number>(766).fill(0)] })) });
  }));
  await build("quote", [a]);
  const query = quantize([1, 0, ...Array<number>(766).fill(0)]);
  const hits = vectorHits(query, await readSemantic("quote"), [a], new Set(), 4, 0.5);
  const rows = cascade(rank, hits, 5);
  expect(rows.map(({ note }) => note.id)).toEqual(["1", "2", "3", "a", "4"]);
  const plan = planFromRanked(rows, "when is the reports backup");
  expect(plan.sources[3]).toMatchObject({ noteId: "a", headingPath: ["Topic", "قرار الخطة"], quote: "نسخة التقارير عند التاسعة." });
  expect(noteInputs(a).some(({ passage }) => passage.text === hits[0].passage.text)).toBe(true);
});

it("validates dimensions and reorders provider vectors by explicit response index", async () => {
  const cfg: EmbeddingConfig = { provider: "openrouter", model: EMBEDDING_PROVIDERS.openrouter.model, apiKey: "test" };
  const fetch = vi.fn(async (_url: string, init: RequestInit) => {
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ provider: { data_collection: "deny", only: ["deepinfra"], allow_fallbacks: false } });
    return Response.json({ data: [{ index: 1, embedding: [-0.1, ...Array(2559).fill(0)] }, { index: 0, embedding: [0.1, ...Array(2559).fill(0)] }] });
  });
  vi.stubGlobal("fetch", fetch);
  const signal = new AbortController().signal;
  const vectors = await embed(cfg, ["الأول", "الثاني"], "document", signal);
  expect(vectors.map((v) => v[0])).toEqual([127, -127]);
  fetch.mockResolvedValueOnce(Response.json({ data: [{ index: 0, embedding: [1] }] }));
  await expect(embed(cfg, ["الأول"], "query", signal)).rejects.toThrow(/unexpected embedding/);
});
