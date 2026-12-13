/** Which language a question or a note is written in, as far as the word search needs to know.
 *
 *  The word search matches words. That is its strength - it is instant, it runs on the device and it needs no
 *  key - and it is also its one blind spot: "ميزانية" and "budget" are the same idea and no amount of BM25
 *  will ever connect them. His notebook is mixed, so a question in one language over a note in the other
 *  found nothing at all, and the panel then said it had searched and found nothing, which is true and useless.
 *
 *  This module is the part of the bridge that can be decided without a model: which script a piece of text is
 *  written in, and whether a question and a notebook are far enough apart that a translation is worth asking
 *  for. The translation itself is one model call, made only when the word search has already failed.
 */

/** The scripts the search distinguishes. A word in each is a different word, and that is the whole problem. */
export type Script = "arabic" | "latin" | "other" | "none";

// Letters only: Arabic-Indic digits and the Arabic question mark live in the same Unicode block as the
// letters, and counting them would make "؟!" look like an Arabic question.
const LETTER = /\p{L}/u;
const ARABIC = /\p{Script=Arabic}/u;
const LATIN = /\p{Script=Latin}/u;

/** The script most of a text's letters are in. A tie goes to the script that appears first, because a
 *  question written in Arabic with an English product name in it is an Arabic question. */
export function scriptOf(text: string): Script {
  let arabic = 0;
  let latin = 0;
  let first: Script = "none";
  for (const ch of text) {
    if (!LETTER.test(ch)) continue;
    const script: Script = ARABIC.test(ch) ? "arabic" : LATIN.test(ch) ? "latin" : "none";
    if (script === "none") continue;
    if (first === "none") first = script;
    if (script === "arabic") arabic += 1;
    else latin += 1;
  }
  if (arabic === 0 && latin === 0) return "none";
  if (arabic === latin) return first;
  return arabic > latin ? "arabic" : "latin";
}

/** The scripts a set of notes is written in, in the order they first appear. A mixed notebook answers with
 *  both, which is exactly why the bridge has to work in both directions rather than assuming one language. */
export function notebookScripts(notes: readonly { title: string; content: string }[]): Script[] {
  const seen: Script[] = [];
  for (const note of notes) {
    const s = scriptOf(`${note.title} ${note.content}`);
    if (s !== "none" && !seen.includes(s)) seen.push(s);
  }
  return seen;
}

/** Whether a question needs the bridge: it is written in a script the notebook does not use at all, or the
 *  notebook is mixed. A question in the notebook's own script does not pay for a translation call, and a
 *  notebook with only one script never asks for the other unless the question is in it. */
export function needsBridge(question: string, scripts: readonly Script[]): boolean {
  const q = scriptOf(question);
  if (q === "none") return false;
  if (scripts.length === 0) return false;
  if (scripts.length > 1) return true;
  return scripts[0] !== q;
}

/** The language name to ask a model for, from the script. A bridge into "other" is not a language anybody can
 *  translate into, so it is not offered. */
export function languageOf(script: Script): "Arabic" | "English" | null {
  if (script === "arabic") return "Arabic";
  if (script === "latin") return "English";
  return null;
}

/** The terms a bridged query contributes, cleaned: a model asked for search words sometimes answers with a
 *  sentence, and a sentence in the index matches nothing. Words and numbers only, no punctuation, no
 *  duplicates, nothing one character long. */
export function bridgeTerms(raw: string): string[] {
  const out: string[] = [];
  for (const word of raw.split(/[^\p{L}\p{N}]+/u)) {
    const w = word.trim();
    if (w.length < 2) continue;
    if (!out.includes(w)) out.push(w);
  }
  return out.slice(0, 40);
}

/** What the panel says when a bridged search is what found the notes: the person is told their question was
 *  searched in another language too, because otherwise an answer from an English note to an Arabic question
 *  looks like the app reading his mind. */
export function bridgeNote(from: Script, to: Script): string {
  const a = languageOf(from);
  const b = languageOf(to);
  if (!a || !b) return "Your notes are written in another script, so the search also looked for translations of your words.";
  return `Nothing matched your words directly, so the search also looked for them in ${b}, which is the language of these notes.`;
}
