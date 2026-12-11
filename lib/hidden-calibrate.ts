/** Measuring the line hidden links are drawn at, on the model this device actually uses.
 *
 *  A threshold belongs to the model it was measured on. The app has measured numbers for the models it ships
 *  with, and for anything else it refuses to draw a link rather than borrow a number: a line at a threshold
 *  nobody measured is an invented connection, and an invented connection costs more trust than a missing one.
 *
 *  The measurement is the one the repo's own calibration produced: pairs of sentences that mean the same thing
 *  must score above the line, pairs that do not must score below it. It runs on the person's own key, on their
 *  own device, once, and the number it produces is stored for that model.
 */
import { embed, type EmbeddingConfig } from "./embedding-providers";

/** Pairs that mean the same thing in different words: a note about one of these should link to a note about
 *  the other. Half of them are Arabic and half English, because his notebook is both. */
export const CALIBRATION_POSITIVES: readonly [string, string][] = [
  ["The grocery budget is 4000 EGP every month.", "I spend four thousand pounds a month on food shopping."],
  ["The launch moves to January so the pricing page can be written in Arabic first.", "We delayed the release until January to finish the Arabic pricing."],
  ["Kemet Vault stores the notes locally and syncs nothing by default.", "Notes live on the device; nothing leaves it unless you turn sync on."],
  ["The contract goes to Karim on Thursday.", "Karim receives the agreement at the end of the week."],
  ["ميزانية البقالة 4000 جنيه كل شهر.", "بصرف أربعة آلاف جنيه شهريًا على الأكل."],
  ["تأجل الإطلاق إلى يناير لحين الانتهاء من صفحة الأسعار بالعربية.", "أرجأنا الإصدار لشهر يناير عشان نخلص تسعير النسخة العربية."],
  ["كريم بيبعت العقد يوم الخميس.", "العقد هيوصل لكريم آخر الأسبوع."],
  ["المشروع بيخزن الملاحظات على الجهاز ومش بيرفع حاجة.", "النوتس محفوظة محليًا ومفيش رفع للسيرفر."],
  ["Retrieval lands in phase two with a citation on every answer.", "In the second phase, each answer will name its source."],
  ["The graph labels the hubs first and fades the rest in as you zoom.", "Names appear for the important notes, and more of them the closer you look."],
];

/** Pairs that must stay apart: different subjects that share ordinary words. */
export const CALIBRATION_NEGATIVES: readonly [string, string][] = [
  ["The grocery budget is 4000 EGP every month.", "The train to Alexandria leaves at eight in the morning."],
  ["The launch moves to January.", "The reading list has three books about systems."],
  ["Kemet Vault stores notes locally.", "The graph draws the notes you wrote as dots."],
  ["The contract goes to Karim on Thursday.", "The weekly review summarises the tasks in your notes."],
  ["ميزانية البقالة 4000 جنيه.", "القطر للإسكندرية بيقوم الساعة ٨ الصبح."],
  ["تأجل الإطلاق إلى يناير.", "قائمة القراءة فيها تلات كتب عن الأنظمة."],
  ["المشروع بيخزن الملاحظات على الجهاز.", "الجراف بيرسم النوتس اللي كتبتها نقط."],
  ["The budget is set in March.", "The budget review meeting was moved to April."],
  ["I bought olive oil and rice.", "The rice cooker is in the kitchen cupboard."],
];

/** How many requests the measurement makes: one call per pair, both sentences in the same call where the
 *  provider allows a batch. The number is said out loud before the person presses anything. */
export const CALIBRATION_PAIRS = CALIBRATION_POSITIVES.length + CALIBRATION_NEGATIVES.length;

export type Measurement = {
  /** The line to draw links at. */
  min: number;
  /** How far the closest pair sits from the line on each side. Zero or less means the two sets overlap. */
  margin: number;
  /** How many pairs landed on the wrong side of the line. */
  overlap: number;
};

/** Where to draw the line, from the scores of the two sets.
 *
 *  The line goes halfway between the highest score that must not link and the lowest that must: that is the
 *  widest gap between the two sets, so it is the point furthest from both kinds of mistake. When they overlap
 *  there is no such gap, and the honest answer is that this model cannot separate them. */
export function measureThreshold(positive: readonly number[], negative: readonly number[]): Measurement | null {
  if (positive.length === 0 || negative.length === 0) return null;
  const lowestPositive = Math.min(...positive);
  const highestNegative = Math.max(...negative);
  const min = (lowestPositive + highestNegative) / 2;
  const overlap = positive.filter((s) => s < min).length + negative.filter((s) => s > min).length;
  return { min: Math.round(min * 1000) / 1000, margin: Math.round((lowestPositive - highestNegative) * 1000) / 1000, overlap };
}

/** Cosine similarity of two quantised vectors, both of which the provider returns normalised. */
export function cosine(a: Int8Array, b: Int8Array): number {
  if (a.length !== b.length) return 0;
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / Math.sqrt(na * nb) : 0;
}

/** Runs the measurement. Every pair goes in one request, so the cost is the number the button names. */
export async function calibrateHidden(config: EmbeddingConfig, signal: AbortSignal): Promise<Measurement | null> {
  const pairs = [...CALIBRATION_POSITIVES.map((p) => ({ p, expected: true })), ...CALIBRATION_NEGATIVES.map((p) => ({ p, expected: false }))];
  const positive: number[] = [];
  const negative: number[] = [];
  for (const { p, expected } of pairs) {
    signal.throwIfAborted();
    const [a, b] = await embed(config, [p[0], p[1]], "document", signal);
    (expected ? positive : negative).push(cosine(a, b));
  }
  return measureThreshold(positive, negative);
}
