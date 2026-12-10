/** Where a link to a heading or to a block lands.
 *
 *  `[[Note#Heading]]` opens the note and has to scroll to the section; `((id))` jumps to a line inside the
 *  note it is written in. Both need the same thing from the renderer: a stable id on the element the link
 *  points at, produced by one function so the id the reader writes and the id the renderer emits cannot
 *  disagree.
 *
 *  The ids are prefixed (`h-`, `block-`) on purpose. DOMPurify refuses an id that collides with a property
 *  of the document (`title`, `head`, `body`…), so a heading called "Title" would lose its anchor if the
 *  id were the bare slug.
 */

/** The slug a heading's text becomes. Letters and digits in any script survive, so an Arabic heading gets
 *  an Arabic id; everything else becomes a hyphen. Case and spacing are folded, so `[[Note#My Heading]]`
 *  and `[[Note#my  heading]]` land in the same place. */
export function headingSlug(text: string): string {
  const slug = text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]+/gu, "")
    .replace(/[\s_]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80);
  return slug || "section";
}

/** The element id for a heading, with a counter for a repeated name: the second "Notes" is `h-notes-2`,
 *  and a link to `#Notes` lands on the first one, which is what a reader expects. */
export function headingIdFactory(): (text: string) => string {
  const seen = new Map<string, number>();
  return (text: string) => {
    const slug = headingSlug(text);
    const n = (seen.get(slug) ?? 0) + 1;
    seen.set(slug, n);
    return n === 1 ? `h-${slug}` : `h-${slug}-${n}`;
  };
}

/** The element id a `^id` block anchor carries. */
export const blockId = (name: string) => `block-${headingSlug(name)}`;

/** A name a person may write after `^` or inside `(( ))`: letters, digits, hyphen, underscore. */
export const BLOCK_NAME = /^[\p{L}\p{N}_-]{1,64}$/u;

/** The id shape the sanitiser will keep. Anything else is dropped, so a note cannot invent an id that
 *  collides with the app's own markup. */
export const ANCHOR_ID = /^(?:h|fn|fnref|block)-[\p{L}\p{N}-]{1,96}$/u;

const scroller = (el: Element | null): boolean => {
  if (!el) return false;
  // jsdom has no layout, so the method is missing there; a reader with a DOM always has it.
  if (typeof (el as HTMLElement).scrollIntoView === "function") (el as HTMLElement).scrollIntoView({ block: "start" });
  return true;
};

/** Scrolls the reading container to the heading `[[Note#Heading]]` named, once that note is on screen.
 *  False when the note has no such heading, so the caller can say so instead of doing nothing. */
export function headingElement(root: ParentNode, heading: string): HTMLElement | null {
  return root.querySelector<HTMLElement>(`[id="${CSS_escape(`h-${headingSlug(heading)}`)}"]`);
}

export function scrollToHeading(root: ParentNode, heading: string): boolean {
  return scroller(headingElement(root, heading));
}

/** The rendered heading an outline row names.
 *
 *  Found by text and level rather than by id, because the ids are slugs: two sections can be called the same
 *  thing (`h-notes`, `h-notes-2`), and the outline knows which one it means by where the row sits among the
 *  headings that read alike. `occurrence` is that place, counted from zero.
 */
export function headingNodeAt(root: ParentNode, text: string, level: number, occurrence: number): HTMLElement | null {
  let seen = 0;
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6"))) {
    if (el.tagName.toLowerCase() !== `h${level}`) continue;
    if ((el.textContent ?? "").trim() !== text) continue;
    if (seen === occurrence) return el;
    seen += 1;
  }
  return null;
}

/** Scrolls to a `^id` block. */
export function scrollToBlock(root: ParentNode, name: string): boolean {
  return scroller(root.querySelector(`[id="${CSS_escape(blockId(name))}"]`));
}

/** The escape an id needs before it can be used in a selector. Ids here are slugs, but a heading in a
 *  script with combining marks is not guaranteed to be, and `querySelector` throwing is not an answer. */
function CSS_escape(value: string): string {
  const esc = (globalThis as { CSS?: { escape?: (v: string) => string } }).CSS?.escape;
  if (esc) return esc(value);
  return value.replace(/["\\]/g, "\\$&");
}
