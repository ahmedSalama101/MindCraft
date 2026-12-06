/** Footnotes: `[^1]` in the text, `[^1]: the note` at the bottom, drawn as a numbered list under the note.
 *
 *  A footnote is two tokens that have to agree: the reference numbers itself by the order it is read, and
 *  the definition is drawn in the list at the end. The list is therefore built after the body has been
 *  parsed, from state that lives for exactly one render (`lib/markdown.ts` resets it per call), so a note
 *  embedded in another note gets its own list instead of borrowing the host's numbering.
 *
 *  An unreferenced definition is not drawn, which is Obsidian's behaviour and the honest one: a list of
 *  notes nobody points at is not part of what the reader was reading.
 */

export type FootnoteEntry = {
  /** The number the reference shows, assigned in reading order. */
  n: number;
  /** The definition's rendered inline HTML, or null when the note only references it. */
  html: string | null;
  /** How many references have been drawn. The first one owns the id the definition links back to. */
  refs: number;
  /** Whether anything in the note points here. A definition nothing cites is not drawn: a list of notes
   *  nobody refers to is not part of what the reader was reading. */
  cited: boolean;
};

export type FootnoteState = {
  /** By label, lowercased: `[^A]` and `[^a]` are one footnote. */
  byLabel: Map<string, FootnoteEntry>;
  /** Makes the ids in one rendered note unique against every other rendered note on the page. */
  pass: number;
};

let passes = 0;

export function createFootnoteState(): FootnoteState {
  passes += 1;
  return { byLabel: new Map(), pass: passes };
}

export const footnoteKey = (label: string) => label.trim().toLowerCase();

/** The entry for a label, created on first sight. A reference creates it; a definition fills in `html`. */
export function footnoteEntry(state: FootnoteState, label: string): FootnoteEntry {
  const key = footnoteKey(label);
  let entry = state.byLabel.get(key);
  if (!entry) {
    entry = { n: state.byLabel.size + 1, html: null, refs: 0, cited: false };
    state.byLabel.set(key, entry);
  }
  return entry;
}

export const footnoteIds = (state: FootnoteState, label: string) => {
  const entry = footnoteEntry(state, label);
  return { ref: `fnref-${state.pass}-${entry.n}`, def: `fn-${state.pass}-${entry.n}` };
};

/** The id of one reference. A footnote cited twice has two references and one id between them: the first
 *  one carries it, and the way back from the definition lands there. Two elements with the same id is not
 *  a document, and a fragment link to it goes to whichever the browser found first. */
const refId = (state: FootnoteState, label: string) => {
  const entry = footnoteEntry(state, label);
  if (entry.refs === 0) {
    entry.refs = 1;
    return ` id="${footnoteIds(state, label).ref}"`;
  }
  return "";
};

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The reference: a superscript that links to its definition, with the label as its accessible name so a
 *  screen reader says "footnote 2" rather than reading a stray digit. */
export function renderFootnoteRef(state: FootnoteState, label: string): string {
  const ids = footnoteIds(state, label);
  const entry = footnoteEntry(state, label);
  entry.cited = true;
  return `<sup class="footnote-ref"${refId(state, label)}><a href="#${ids.def}" aria-label="Footnote ${entry.n}: ${esc(label)}">${entry.n}</a></sup>`;
}

/** The list at the end of the note: one entry per referenced footnote, in reference order. Empty when the
 *  note references nothing, so a note with no footnotes gains no markup at all. */
export function renderFootnoteList(state: FootnoteState): string {
  const used = [...state.byLabel.entries()].filter(([, e]) => e.cited).sort((a, b) => a[1].n - b[1].n);
  if (!used.length) return "";
  const items = used
    .map(([label, entry]) => {
      const ids = footnoteIds(state, label);
      const body = entry.html ?? `<span class="footnote-missing">No definition for [^${esc(label)}].</span>`;
      return `<li id="${ids.def}" class="footnote-item">${body} <a class="footnote-back" href="#${ids.ref}" aria-label="Back to the reference">↩</a></li>`;
    })
    .join("");
  return `<div class="footnotes" role="doc-endnotes"><hr><ol>${items}</ol></div>`;
}
