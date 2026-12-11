import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { EMBEDDING_PROVIDERS, embed, quantize, embeddingProvider, type EmbeddingProvider } from "./embedding-providers";
import { HIDDEN_MEASURED, hiddenLine } from "./hidden-links";
import type { Note } from "./notes";
import { noteInputs } from "./semantic";
import { vectorNorm } from "./semantic";

/**
 * Where the line between "these two notes mean the same thing" and "these two notes are both about coffee"
 * actually falls, measured rather than guessed. The shipped number lives in HIDDEN_MEASURED, keyed by the model
 * it was measured on, and this test is what produced it and what keeps it honest.
 *
 * The fixture is pairs a person would and would not want linked: paraphrases in English, an Arabic pair and
 * an Arabic/English pair, long notes as well as short ones, and hard negatives that share a topic without
 * sharing a claim. It runs only with a local model, like the search evaluation next to it:
 *
 *   python -m venv /tmp/mindcraft-eval-venv
 *   /tmp/mindcraft-eval-venv/bin/pip install numpy onnxruntime tokenizers
 *   mkdir -p /tmp/mindcraft-eval-model && curl -fL \
 *     https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/onnx/model_quantized.onnx \
 *     -o /tmp/mindcraft-eval-model/model.onnx && curl -fL \
 *     https://huggingface.co/Xenova/multilingual-e5-small/resolve/main/tokenizer.json \
 *     -o /tmp/mindcraft-eval-model/tokenizer.json
 *   MINDCRAFT_EVAL_PYTHON=/tmp/mindcraft-eval-venv/bin/python MINDCRAFT_EVAL_MODEL=/tmp/mindcraft-eval-model \
 *     npx vitest run lib/hidden-links-calibration.test.ts
 *
 * The number it prints is what the app ships. E5's similarities sit in a high, narrow band, so this threshold
 * belongs to this model and must not be carried to a hosted provider.
 */
const python = process.env.MINDCRAFT_EVAL_PYTHON;
const model = process.env.MINDCRAFT_EVAL_MODEL;
const suite = python && model ? describe : describe.skip;

type Fixture = { id: string; title: string; content: string };

const note = (id: string, title: string, content: string): Fixture => ({ id, title, content });

// Pairs a person would want linked: the same idea, different words.
const POSITIVE: Fixture[][] = [
  [
    note("fasting", "Intermittent fasting", "Eating only between noon and eight, most days. It is easier than counting calories and I stopped snacking at night."),
    note("window", "The eight hour window", "Keeping meals inside an eight hour stretch leaves sixteen hours without food. My energy in the morning is better than it was on three meals."),
  ],
  [
    note("interview", "Thursday's interview", "Rehearse the two projects I can talk about in detail, and the questions I want to ask about how the team plans its work."),
    note("hiring-manager", "Before meeting the hiring manager", "Practise describing what I built and why, out loud, twice. Prepare three questions about their roadmap and how decisions get made."),
  ],
  [
    note("flat-costs", "Cost of the Maadi flat", "Rent, electricity, water, internet and the building's monthly fee. Around nine thousand a month before food."),
    note("cairo-budget", "What the Cairo apartment really costs me", "Once the bills and the service charge are added to the rent, the flat takes most of one salary each month."),
  ],
  [
    note("saving-plan", "خطة التوفير الشهرية", "أحاول أن أوفر ثلث المرتب كل شهر وأضع الباقي في مصاريف البيت والمواصلات."),
    note("salary-split", "كيف أقسم مرتبي", "تقسيم الدخل إلى جزء للادخار وجزء للمعيشة اليومية يساعدني على عدم السحب من المدخرات."),
  ],
  [
    note("stoicism", "Reading list on Stoicism", "Marcus Aurelius, Epictetus, and the idea that only my own judgement is mine to control."),
    note("control", "Books about what I cannot control", "The theme I keep returning to: separating what depends on me from what does not, and acting on the first only."),
  ],
  [
    note("dahab", "Dahab in March", "Three nights, the Blue Hole early before the crowds, and the canyon walk at sunset."),
    note("red-sea-diving", "Diving weekend on the Red Sea coast", "Two morning dives, an afternoon free, and a cheap guesthouse a short walk from the water."),
  ],
  [
    note("coffee-ratio", "Coffee brewing ratio", "Sixty grams of beans per litre of water for the V60, a little finer than I used last week."),
    note("grams-per-litre", "How much coffee per cup", "I keep forgetting the numbers: roughly one gram of ground coffee for every sixteen grams of water."),
  ],
  [
    note("shoulder", "Gym plan and the shoulder", "Nothing overhead until the shoulder settles. Rows, pulls and carries, and the pressing goes back in slowly."),
    note("rotator-cuff", "Rehab exercises", "Band work for the rotator cuff, external rotation and scapular control, twice a day for six weeks."),
  ],
  [
    note("sleep", "Sleep hygiene notes", "No screens after ten, the room cold, and the same wake time even at the weekend."),
    note("waking-at-three", "Why I keep waking at three", "I fall asleep fine and then surface in the middle of the night. The nights I stay off the phone are the ones I sleep through."),
  ],
  [
    note("app-idea", "فكرة تطبيق ملاحظات", "تطبيق ملاحظات يعمل بدون إنترنت ويحفظ كل شيء على الجهاز، مع بحث يفهم المعنى لا الكلمات فقط."),
    note("local-first", "A notes app that never phones home", "Everything stays on the device, no account, and search that finds a note by what it means rather than the exact words in it."),
  ],
  [
    note("long-training", "Training plan, weeks 1 to 4", "Base weeks. Three easy runs, one longer run on Friday, nothing fast. The point of these weeks is time on the feet, not pace.\n\nKeep the heart rate low enough that I could hold a conversation. If I cannot, slow down or walk.\n\nStrength twice a week: squats, single leg work, and the calf raises the physio gave me."),
    note("base-building", "Building an aerobic base", "Easy mileage, mostly conversational effort, and patience with the pace. Two lifting sessions a week to keep the legs and the calves strong.\n\nNo intervals yet. The fast work comes after the base is there, not before."),
  ],
];

// Pairs that must not be linked: unrelated, and the harder case of two notes about the same subject that say
// different things.
const NEGATIVE: Fixture[][] = [
  [
    note("coffee-ratio-2", "Coffee brewing ratio", "Sixty grams of beans per litre of water for the V60, a little finer than I used last week."),
    note("shoulder-2", "Gym plan and the shoulder", "Nothing overhead until the shoulder settles. Rows, pulls and carries, and the pressing goes back in slowly."),
  ],
  [
    note("dahab-2", "Dahab in March", "Three nights, the Blue Hole early before the crowds, and the canyon walk at sunset."),
    note("flat-costs-2", "Cost of the Maadi flat", "Rent, electricity, water, internet and the building's monthly fee. Around nine thousand a month before food."),
  ],
  [
    note("coffee-shops", "Coffee shops near the office", "The one on the corner opens at seven and takes card. The other is cheaper and always full."),
    note("coffee-ratio-3", "Coffee brewing ratio", "Sixty grams of beans per litre of water for the V60, a little finer than I used last week."),
  ],
  [
    note("sleep-2", "Sleep hygiene notes", "No screens after ten, the room cold, and the same wake time even at the weekend."),
    note("stoicism-2", "Reading list on Stoicism", "Marcus Aurelius, Epictetus, and the idea that only my own judgement is mine to control."),
  ],
  [
    note("saving-plan-2", "خطة التوفير الشهرية", "أحاول أن أوفر ثلث المرتب كل شهر وأضع الباقي في مصاريف البيت والمواصلات."),
    note("app-idea-2", "فكرة تطبيق ملاحظات", "تطبيق ملاحظات يعمل بدون إنترنت ويحفظ كل شيء على الجهاز، مع بحث يفهم المعنى لا الكلمات فقط."),
  ],
  [
    note("spanish", "Learning Spanish vocabulary", "Thirty new words a week, reviewed with flashcards on the commute."),
    note("calligraphy", "Notes on Arabic calligraphy practice", "The thuluth script needs a steadier hand than mine. Twenty minutes of letter forms before anything else."),
  ],
  [
    note("spanish-2", "Learning Spanish vocabulary", "Thirty new words a week, reviewed with flashcards on the commute."),
    note("dahab-3", "Dahab in March", "Three nights, the Blue Hole early before the crowds, and the canyon walk at sunset."),
  ],
  [
    note("long-neg-a", "Notes from the doctor's visit", "Blood pressure is fine, the cholesterol is slightly high. Come back in six months, keep walking, and cut the fried food.\n\nThe prescription is unchanged. He wants the fasting sugar checked again next time."),
    note("long-neg-b", "Books I want to read this year", "Twelve titles, mostly history and two novels. One book a month is realistic if I read on the metro instead of scrolling.\n\nStart with the one about the Ottoman provinces, then the biography."),
  ],
];

/** Mean of a note's chunk vectors, normalized: the same pooling lib/hidden-links.ts does. */
function pooled(vectors: Int8Array[]): Float32Array {
  const dims = vectors[0].length;
  const sum = new Float32Array(dims);
  for (const vector of vectors) for (let i = 0; i < dims; i += 1) sum[i] += vector[i];
  for (let i = 0; i < dims; i += 1) sum[i] /= vectors.length;
  const norm = Math.sqrt(sum.reduce((acc, v) => acc + v * v, 0));
  for (let i = 0; i < dims; i += 1) sum[i] /= norm;
  return sum;
}

const cosine = (a: Float32Array, b: Float32Array) => a.reduce((acc, v, i) => acc + v * b[i], 0);

suite("hidden links: where the line actually falls (optional)", () => {
  it("measures the shipped threshold against paraphrases and hard negatives", () => {
    const pairs = [...POSITIVE.map((p) => ({ pair: p, want: true })), ...NEGATIVE.map((p) => ({ pair: p, want: false }))];
    const notes: Fixture[] = pairs.flatMap(({ pair }) => pair);

    // Chunks the way the app builds them, so a long note is pooled from the same passages the index holds.
    const inputs = notes.map((n) => noteInputs(n as unknown as Note));
    const texts = inputs.flatMap((list) => list.map(({ text }) => `passage: ${text}`));
    const run = spawnSync(python!, ["scripts/semantic-eval.py", model!], { input: JSON.stringify(texts), encoding: "utf8", maxBuffer: 32 << 20 });
    if (run.status !== 0) throw new Error(run.error?.message || run.stderr);
    const vectors = (JSON.parse(run.stdout) as number[][]).map(quantize);

    let next = 0;
    const pooledById = new Map<string, Float32Array>();
    notes.forEach((n, i) => {
      const own = inputs[i].map(() => vectors[next++]);
      pooledById.set(n.id, pooled(own));
      // A note's own norm is 1 after pooling, which the vectorNorm helper is what the app uses to check.
      expect(vectorNorm(own[0])).toBeGreaterThan(0);
    });

    // One reading: the pooled note cosine, which is what a link is scored on. A note in this fixture is a
    // single passage, so a per-passage reading would be the same arithmetic twice.
    const measured = pairs.map(({ pair, want }) => ({
      want,
      score: cosine(pooledById.get(pair[0].id)!, pooledById.get(pair[1].id)!),
      a: pair[0].id,
      b: pair[1].id,
    }));
    const positives = measured.filter((m) => m.want).map((m) => m.score).sort((x, y) => x - y);
    const negatives = measured.filter((m) => !m.want).map((m) => m.score).sort((x, y) => x - y);

    console.log(`\npooled  positives: ${positives.map((s) => s.toFixed(3)).join(" ")}`);
    console.log(`pooled  negatives: ${negatives.map((s) => s.toFixed(3)).join(" ")}`);
    console.log(`lowest positive ${positives[0].toFixed(3)}  highest negative ${negatives[negatives.length - 1].toFixed(3)}  shipped min ${HIDDEN_MEASURED["offline-e5"]}`);
    for (const row of measured.sort((x, y) => y.score - x.score)) {
      console.log(`${row.want ? "want" : "not "} ${row.score.toFixed(3)}  ${row.a} / ${row.b}`);
    }
    // What each candidate threshold would do to this fixture, so the number is chosen from a table.
    for (const t of [0.8, 0.81, 0.815, 0.82, 0.83, 0.84, 0.85]) {
      const fp = measured.filter((m) => !m.want && m.score >= t).length;
      const fn = measured.filter((m) => m.want && m.score < t).length;
      console.log(`min ${t}: ${fp} wrong link(s), ${fn} missed`);
    }

    // The shipped number has to be above every pair that must not link. Missing one paraphrase is the
    // cheaper error: an invented link costs trust, a missing one costs nothing but a click.
    const worstNegative = Math.max(...measured.filter((m) => !m.want).map((m) => m.score));
    const measuredMin = HIDDEN_MEASURED["offline-e5"];
    expect(measuredMin).toBeGreaterThan(worstNegative);
    const missed = measured.filter((m) => m.want && m.score < measuredMin).length;
    expect(missed).toBeLessThanOrEqual(1);
  });
});

/** The same fixture through a hosted provider, with the app's own request.
 *
 *  The local model above is measured by a Python harness; a provider is measured by the code the app itself
 *  uses to embed a note - `embed()` with the note's title, the same batch size and the same quantization - so
 *  the numbers belong to the exact input the index holds, not to a second implementation of it.
 *
 *  None of his notes are sent: the fixture is the synthetic pairs above. Run it with the provider and the key
 *  in the environment, never on the command line where it would land in a shell history:
 *
 *    MINDCRAFT_EVAL_PROVIDER=gemini MINDCRAFT_EVAL_KEY=... npx vitest run lib/hidden-links-calibration.test.ts
 */
const provider = process.env.MINDCRAFT_EVAL_PROVIDER;
const providerKey = process.env.MINDCRAFT_EVAL_KEY;
const providerSuite = provider && providerKey && embeddingProvider(provider) ? describe : describe.skip;

providerSuite("hidden links: where the line falls on a hosted provider (optional)", () => {
  it("measures the same fixture through the provider the app is set to", async () => {
    const spec = EMBEDDING_PROVIDERS[provider as EmbeddingProvider];
    const config = { provider: provider as EmbeddingProvider, model: spec.model, apiKey: providerKey! };
    const pairs = [...POSITIVE.map((p) => ({ pair: p, want: true })), ...NEGATIVE.map((p) => ({ pair: p, want: false }))];
    const notes: Fixture[] = pairs.flatMap(({ pair }) => pair);
    const inputs = notes.map((n) => noteInputs(n as unknown as Note));
    const texts = inputs.flatMap((list) => list.map(({ text }) => text));
    const titles = notes.flatMap((n, i) => inputs[i].map(() => n.title));

    const vectors: Int8Array[] = [];
    const controller = new AbortController();
    for (let at = 0; at < texts.length; at += spec.batch) {
      vectors.push(...await embed(config, texts.slice(at, at + spec.batch), "document", controller.signal, titles.slice(at, at + spec.batch)));
    }
    expect(vectors.length).toBe(texts.length);

    let next = 0;
    const pooledById = new Map<string, Float32Array>();
    notes.forEach((n, i) => {
      const own = inputs[i].map(() => vectors[next++]);
      pooledById.set(n.id, pooled(own));
    });
    const measured = pairs.map(({ pair, want }) => ({
      want, a: pair[0].id, b: pair[1].id,
      score: cosine(pooledById.get(pair[0].id)!, pooledById.get(pair[1].id)!),
    }));
    const positives = measured.filter((m) => m.want).map((m) => m.score).sort((x, y) => x - y);
    const negatives = measured.filter((m) => !m.want).map((m) => m.score).sort((x, y) => x - y);

    console.log(`\nprovider ${provider} ${spec.model}`);
    console.log(`pooled  positives: ${positives.map((s) => s.toFixed(3)).join(" ")}`);
    console.log(`pooled  negatives: ${negatives.map((s) => s.toFixed(3)).join(" ")}`);
    console.log(`lowest positive ${positives[0].toFixed(3)}  highest negative ${negatives[negatives.length - 1].toFixed(3)}`);
    for (const row of [...measured].sort((x, y) => y.score - x.score)) {
      console.log(`${row.want ? "want" : "not "} ${row.score.toFixed(3)}  ${row.a} / ${row.b}`);
    }
    const candidates = [...new Set(measured.map((m) => Number(m.score.toFixed(3))))].sort((x, y) => x - y);
    for (const t of candidates) {
      const wrong = measured.filter((m) => !m.want && m.score >= t).length;
      const missed = measured.filter((m) => m.want && m.score < t).length;
      if (wrong <= 1) console.log(`min ${t}: ${wrong} wrong link(s), ${missed} missed`);
    }
    console.log(`row to add: HIDDEN_MEASURED["${spec.model}"] = <the min with 0 wrong links and the fewest missed>`);

    // A measurement, not a verdict: it has to have produced numbers for both sides to be worth reading.
    expect(positives.length).toBe(POSITIVE.length);
    expect(negatives.length).toBe(NEGATIVE.length);
    for (const score of measured.map((m) => m.score)) {
      expect(Number.isFinite(score)).toBe(true);
      expect(score).toBeGreaterThan(-1);
      expect(score).toBeLessThanOrEqual(1);
    }
  }, 120_000);
});

describe("the line above the graph", () => {
  it("says the count when there are pairs", () => {
    expect(hiddenLine(3, "")).toContain("3 pairs");
    expect(hiddenLine(1, "")).toContain("1 pair.");
  });

  it("says none were found rather than nothing at all", () => {
    // The empty line was the dead end: "nothing found" and "not working" looked the same.
    const line = hiddenLine(0, "");
    expect(line).toContain("none found");
    expect(line).toContain("will appear here");
  });

  it("prefers the reason when there is one", () => {
    expect(hiddenLine(0, "The index is still loading.")).toBe("The index is still loading.");
    expect(hiddenLine(5, "Hidden links have not been calibrated for x y, so they are off.")).toContain("calibrated");
  });
});
