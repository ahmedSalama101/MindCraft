/** Transclusion: `![[Target]]` drawn as the target's body, not as its name.
 *
 *  ADR-0022 decides that an embed is a link the renderer expands at read time. Nothing is stored: the
 *  embed is characters in a note body, so the backup format, the search index and the sync layer do not
 *  know it exists. The link grammar is still `lib/links.ts` and only `lib/links.ts`; this module is the
 *  second half of one link, the part that decides what the renderer draws for it.
 *
 *  Three things can turn an expansion into a frozen tab, and each has one answer here:
 *  a cycle (`A -> B -> A`) is a title on a stack, a fan-out is a depth cap, and a huge target is a
 *  character budget. Every refusal is drawn as a visible line, because a renderer that silently drops
 *  what a note asked for is the failure this app has already paid for once (see `renderChunks`).
 *
 *  The renderer passes its own `render` in rather than importing it, so this module and `lib/markdown.ts`
 *  do not import each other.
 */

import { headingsIn } from "./headings";
import { findByTitle, norm, type Note } from "./notes";

/** A note, its embeds, and their embeds. Deeper than that the renderer draws a link and says why. */
export const EMBED_DEPTH = 2;

/** Characters drawn from all embeds in one note, twice `LARGE_NOTE_CHARS`: past this the rest of the
 *  embeds are links, so a note cannot pull megabytes of other notes into its own DOM.
 *
 *  It is counted per `renderMarkdown` call, and a note over `LARGE_NOTE_CHARS` is rendered in chunks, so
 *  for such a note the ceiling is this much per chunk rather than this much in total. That is bounded -
 *  chunks are at most 200,000 characters and each is one call - but it is larger than the constant reads,
 *  and the honest statement is "400,000 per render, which is per chunk for a chunked note". */
export const EMBED_BUDGET = 400_000;

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

type Frame = { id: string; title: string };

/** The notes being expanded, outermost first. The root note is pushed on the first embed of a pass, so
 *  `A -> B -> A` is refused at B's embed of A rather than one level later. */
let chain: Frame[] = [];
/** Characters of rendered embed output counted so far in this pass. */
let spent = 0;
/** How many nested renders are in flight: only the outermost one owns the state above. */
let nesting = 0;
/** The text at the top of this pass, used to recognise the note that is being read. */
let rootText = "";
let rootFrame: Frame | null | undefined;

/** Starts a render pass. `renderMarkdown` calls this for every render, including the nested ones an embed
 *  makes; only the outermost call resets, and it returns the function that ends the pass. */
export function beginRender(content: string): () => void {
  if (nesting > 0) return () => {};
  chain = [];
  spent = 0;
  rootText = content;
  rootFrame = undefined;
  let ended = false;
  return () => {
    if (ended) return;
    ended = true;
    chain = [];
    spent = 0;
    rootText = "";
    rootFrame = undefined;
  };
}

/** The note this pass is rendering, when it can be recognised. `renderMarkdown` is handed text, not the
 *  note it came from, so this is a lookup by content: exact, once per pass, and only for notes that
 *  actually embed something. A note large enough to be rendered in chunks is not found, and the cost is
 *  one extra expansion level inside the depth cap, never a loop. */
function root(notes: Note[]): Frame | null {
  if (rootFrame !== undefined) return rootFrame;
  const found = rootText ? notes.find((n) => n.content === rootText) : undefined;
  rootFrame = found ? { id: found.id, title: found.title } : null;
  return rootFrame;
}

/** The section `![[Note#Heading]]` asks for: from the heading's line to the next heading of the same or a
 *  higher level, or the end of the note. Null when the note has no such heading. */
export function sliceSection(content: string, heading: string): string | null {
  const want = norm(heading);
  const heads = headingsIn(content);
  const at = heads.findIndex((h) => norm(h.text) === want);
  if (at < 0) return null;
  const next = heads.slice(at + 1).find((h) => h.level <= heads[at].level);
  return content.slice(heads[at].offset, next ? next.offset : content.length);
}

/** The caption: what is being embedded, and the one thing in an embed that acts. It is a wikilink span so
 *  the editor's existing `[data-wiki]` handler opens the target; nothing new is wired for it. */
function caption(title: string, heading: string | undefined, missing: boolean) {
  const shown = heading ? `${title}#${heading}` : title;
  // No dir of its own: the caption is the box's first content, so the box's dir="auto" resolves from the
  // title and the caption inherits it. Putting dir="auto" here as well would leave the box with no text of
  // its own to resolve from, and it would compute ltr (measured in Chrome).
  return `<div class="embed-caption"><span class="wikilink${missing ? " missing" : ""}" role="link" tabindex="0" data-wiki="${esc(title)}">${esc(shown)}</span></div>`;
}

/** The box. `dir="auto"` is the point of it being here: an embed of an Arabic note in an English one has
 *  to read right-to-left inside a left-to-right page, and the read container's direction is the host's.
 *  Without it the Arabic is laid out as an LTR paragraph - left-aligned, full stop at the wrong end - and
 *  the English inside an Arabic note is right-aligned the same way round. */
function box(kind: string, inner: string) {
  return `<div class="embed${kind ? ` ${kind}` : ""}" dir="auto">${inner}</div>`;
}

/** A line of the app's own words: why an embed was refused, or that its note is not written. It carries
 *  `dir="auto"` for the same reason the body does. The box resolves from its caption, and the caption is a
 *  title that can be in another script than this sentence: an Arabic title over "This note is not written
 *  yet" left the English line right-aligned in an Arabic host. The line's own first character decides. */
function noteLine(inner: string) {
  return `<div class="embed-note" dir="auto">${inner}</div>`;
}

function linkHtml(title: string, heading: string | undefined, missing = false, label?: string) {
  const shown = label ?? (heading ? `${title}#${heading}` : title);
  return `<span class="wikilink${missing ? " missing" : ""}" role="link" tabindex="0" data-wiki="${esc(title)}">${esc(shown)}</span>`;
}

/** A checkbox inside an embed belongs to the embedded note's offsets. Until the offset contract lands
 *  (ADR-0019) the renderer already draws them disabled, and this strip keeps them that way if a later
 *  change makes the parent's boxes clickable: a click here must not toggle a line in another note. */
function inert(html: string) {
  return html.replace(/\sdata-task="[^"]*"/g, "").replace(/<input\b(?![^>]*\bdisabled\b)/g, "<input disabled");
}

export type EmbedLink = { target: string; heading?: string };

/** Draws one embed. `render` is the caller's own `renderMarkdown`, which is how the target's body is
 *  produced by the same parser, the same sanitizer and the same link grammar as the note being read. */
export function renderEmbed(embed: EmbedLink, notes: Note[], render: (text: string, notes: Note[]) => string): string {
  const title = embed.target.trim();
  const heading = embed.heading?.trim() || undefined;

  // The root note joins the chain once, on the first embed of the pass, so that A -> B -> A is caught.
  if (chain.length === 0) {
    const r = root(notes);
    if (r) chain.push(r);
  }

  const target = findByTitle(notes, title);
  if (!target) {
    return box(
      "embed-missing",
      `${caption(title, heading, true)}${noteLine(`This note is not written yet. ${linkHtml(title, heading, true, "Create it")}`)}`,
    );
  }

  const seen = chain.findIndex((f) => f.id === target.id);
  if (seen >= 0) {
    // A note already being expanded: draw the line that says so, and nothing else.
    const path = [...chain.slice(seen).map((f) => f.title), target.title].join(" → ");
    return box("embed-circular", noteLine(`Circular embed: ${esc(path)}`));
  }

  const expansions = chain.filter((f) => f.id !== root(notes)?.id).length;
  if (expansions >= EMBED_DEPTH) {
    return box("embed-refused", noteLine(`${linkHtml(title, heading)} was not expanded: embeds nest ${EMBED_DEPTH} deep.`));
  }

  const text = heading ? sliceSection(target.content, heading) : target.content;
  if (text === null) {
    return box(
      "embed-refused",
      noteLine(`No heading "${esc(heading ?? "")}" in ${linkHtml(title, undefined)}.`),
    );
  }

  if (spent + text.length > EMBED_BUDGET) {
    return box(
      "embed-refused",
      noteLine(`${linkHtml(title, heading)} is too large to embed here: this note already draws ${EMBED_BUDGET.toLocaleString("en")} characters of other notes.`),
    );
  }

  chain.push({ id: target.id, title: target.title });
  nesting++;
  let body: string;
  try {
    body = inert(render(text, notes));
  } finally {
    nesting--;
    chain.pop();
  }
  spent += body.length;
  // The body gets its own dir="auto" rather than inheriting the container's: the container's first strong
  // character is the caption (the title), so a note whose title and body are in different scripts would
  // otherwise lay its body out in the title's direction.
  return box("", `${caption(target.title, heading, false)}<div class="embed-body" dir="auto">${body}</div>`);
}
