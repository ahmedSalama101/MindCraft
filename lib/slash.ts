/** The `/` menu: the toolbar's own actions, reachable by typing instead of hunting a row of buttons on a
 *  phone. The registry behind the command palette is not the source here: those commands act on notes and
 *  folders, while these act on the text at the caret, and a menu that offered "Move to Trash" beside
 *  "Heading" would be a menu nobody trusts. What it shares with the toolbar is the insertion itself.
 *
 *  Nothing in here touches the DOM or React: what counts as a command being typed, and which commands match
 *  a query, are pure functions so a test can pin them without a browser.
 */

export type SlashQuery = {
  /** Where the `/` sits: the start of the caret's line. Everything from here to the caret is the query. */
  start: number;
  /** What has been typed after the `/`. */
  query: string;
};

/** The command being typed at the caret, or null.
 *
 *  Only at the start of a line: a `/` inside a sentence is a date, a fraction or a path, and taking that
 *  over would be the menu interrupting. Only one `/`: a second one means the person is typing something
 *  else, and the menu closes rather than swallowing it.
 */
export function slashAt(text: string, caret: number): SlashQuery | null {
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  const head = text.slice(lineStart, caret);
  if (!head.startsWith("/")) return null;
  const rest = head.slice(1);
  if (rest.includes("/")) return null;
  return { start: lineStart, query: rest };
}

export type SlashInsert =
  /** A prefix on the caret's own line, the way the toolbar's Heading and List buttons work. */
  | { kind: "line"; prefix: string }
  /** Text wrapped around the selection, with the caret left inside it. */
  | { kind: "wrap"; left: string; right: string; placeholder?: string }
  /** A block of text that replaces the query, with the caret left at `caretOffset` into it. */
  | { kind: "block"; text: string; caretOffset: number };

export type SlashItem = {
  id: string;
  /** What the row says. */
  label: string;
  /** What it will insert, shown beside the label, because "Heading" alone does not say `##`. */
  hint: string;
  /** Extra words the query may match, so `/ul` finds the bullet list. */
  keywords: string;
  insert: SlashInsert;
};

export const SLASH_ITEMS: SlashItem[] = [
  // Every heading level, because only two of the six could be written from the menu at all.
  { id: "title", label: "Heading 1", hint: "# ", keywords: "h1 title top", insert: { kind: "line", prefix: "# " } },
  { id: "heading", label: "Heading", hint: "## ", keywords: "h2 title section", insert: { kind: "line", prefix: "## " } },
  { id: "subheading", label: "Subheading", hint: "### ", keywords: "h3 section", insert: { kind: "line", prefix: "### " } },
  { id: "h4", label: "Heading 4", hint: "#### ", keywords: "h4", insert: { kind: "line", prefix: "#### " } },
  { id: "h5", label: "Heading 5", hint: "##### ", keywords: "h5", insert: { kind: "line", prefix: "##### " } },
  { id: "h6", label: "Heading 6", hint: "###### ", keywords: "h6", insert: { kind: "line", prefix: "###### " } },
  { id: "bullet", label: "Bullet list", hint: "- ", keywords: "ul unordered point", insert: { kind: "line", prefix: "- " } },
  { id: "number", label: "Numbered list", hint: "1. ", keywords: "ol ordered step", insert: { kind: "line", prefix: "1. " } },
  { id: "task", label: "Task", hint: "- [ ] ", keywords: "todo checkbox check", insert: { kind: "line", prefix: "- [ ] " } },
  { id: "quote", label: "Quote", hint: "> ", keywords: "blockquote cite", insert: { kind: "line", prefix: "> " } },
  // A callout is written as a blockquote whose first line names the type; the caret lands after the
  // marker so the title can be typed straight away, and the body line is already there to write on.
  { id: "callout", label: "Callout", hint: "> [!note]", keywords: "admonition note warning tip info danger box", insert: { kind: "block", text: "> [!note] \n> ", caretOffset: 10 } },
  { id: "code", label: "Code block", hint: "```", keywords: "fence snippet", insert: { kind: "block", text: "```\n\n```", caretOffset: 4 } },
  { id: "math", label: "Math", hint: "$ $", keywords: "formula latex inline equation", insert: { kind: "wrap", left: "$", right: "$", placeholder: "x^2" } },
  { id: "mathblock", label: "Math block", hint: "$$", keywords: "formula latex display equation", insert: { kind: "block", text: "$$\n\n$$", caretOffset: 3 } },
  { id: "table", label: "Table", hint: "2 x 2", keywords: "grid rows columns", insert: { kind: "block", text: "| | |\n| --- | --- |\n| | |", caretOffset: 2 } },
  { id: "divider", label: "Divider", hint: "---", keywords: "rule line horizontal", insert: { kind: "block", text: "---", caretOffset: 3 } },
  { id: "highlight", label: "Highlight", hint: "== ==", keywords: "mark marker", insert: { kind: "wrap", left: "==", right: "==", placeholder: "highlight" } },
  { id: "strike", label: "Strikethrough", hint: "~~ ~~", keywords: "strike delete crossed out", insert: { kind: "wrap", left: "~~", right: "~~", placeholder: "strike" } },
  { id: "link", label: "Link to a note", hint: "[[ ]]", keywords: "wiki internal", insert: { kind: "wrap", left: "[[", right: "]]" } },
  { id: "embed", label: "Embed a note", hint: "![[ ]]", keywords: "transclusion include", insert: { kind: "wrap", left: "![[", right: "]]" } },
  // The attachment id is what makes an image render at all, so the caret lands inside `attach:` where the
  // id goes rather than offering an image tag that cannot show anything.
  { id: "image", label: "Image", hint: "![](attach:)", keywords: "picture photo attachment", insert: { kind: "wrap", left: "![](attach:", right: ")" } },
  { id: "footnote", label: "Footnote", hint: "[^1]", keywords: "reference note cite", insert: { kind: "wrap", left: "[^", right: "]", placeholder: "1" } },
  { id: "blockref", label: "Block reference", hint: "((id))", keywords: "block link anchor", insert: { kind: "wrap", left: "((", right: "))", placeholder: "id" } },
  { id: "bold", label: "Bold", hint: "** **", keywords: "strong", insert: { kind: "wrap", left: "**", right: "**", placeholder: "bold" } },
  { id: "italic", label: "Italic", hint: "* *", keywords: "em", insert: { kind: "wrap", left: "*", right: "*", placeholder: "italic" } },
];

/** The rows a query matches, in the order above. An empty query matches everything: `/` alone is how the
 *  person asks to see the list. */
export function slashItems(query: string, items: readonly SlashItem[] = SLASH_ITEMS): SlashItem[] {
  // Word prefixes, and a substring only from three characters on: `/ul` has to find the bullet list and not
  // the divider, whose keywords contain "rule", while `/head` still has to find the subheading. Every word
  // of the query has to find a word of its own, so `/code block` works too.
  const words = query.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
  if (!words.length) return [...items];
  return items.filter((item) => {
    const own = (item.label + " " + item.keywords).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
    return words.every((w) => own.some((o) => o.startsWith(w) || (w.length >= 3 && o.includes(w))));
  });
}

/** The text and caret that replacing `slash` with `item` produces. Pure, so the awkward part - what happens
 *  to the query the person typed - is a value a test can check rather than a DOM assertion. */
export function applySlash(
  text: string,
  caret: number,
  slash: SlashQuery,
  item: SlashItem,
): { text: string; caret: number; caretEnd: number } {
  const before = text.slice(0, slash.start);
  const after = text.slice(caret);
  if (item.insert.kind === "line") {
    const { prefix } = item.insert;
    // The line's own prefix replaces the query: `##` typed at the start of a line leaves `## `, not `## /`.
    return { text: before + prefix + after, caret: slash.start + prefix.length, caretEnd: slash.start + prefix.length };
  }
  if (item.insert.kind === "wrap") {
    const { left, right, placeholder = "" } = item.insert;
    // The placeholder is selected, not merely stepped over: the next character typed replaces it, which is
    // what a person means when they choose Bold and start typing. Without a placeholder the caret sits
    // between the markers.
    const start = slash.start + left.length;
    return { text: before + left + placeholder + right + after, caret: start, caretEnd: start + placeholder.length };
  }
  const { text: block, caretOffset } = item.insert;
  return { text: before + block + after, caret: slash.start + caretOffset, caretEnd: slash.start + caretOffset };
}

/** The note and caret after putting heading `level` on the caret's line.
 *
 *  A heading is a property of the line, so choosing Heading 2 on a line that already says `# ` has to
 *  replace that marker rather than stack a second one: the toolbar's old H1/H2/H3 buttons prepended, so
 *  pressing H2 on a heading left `## # Title`, which renders as a heading whose text starts with `#`.
 *  Levels are clamped to 1..6 because the renderer knows no seventh, and the line's own marker is the only
 *  thing that changes: the words and every other line stay exactly as they were. */
export function applyHeading(text: string, caret: number, level: number): { text: string; caret: number } {
  const prefix = "#".repeat(Math.min(6, Math.max(1, Math.round(level)))) + " ";
  const lineStart = text.lastIndexOf("\n", caret - 1) + 1;
  const existing = /^#{1,6}[ \t]+/.exec(text.slice(lineStart));
  const oldLen = existing ? existing[0].length : 0;
  const next = text.slice(0, lineStart) + prefix + text.slice(lineStart + oldLen);
  // The caret keeps its place in the line, and never lands inside the new marker when it was at the start.
  const moved = Math.max(lineStart + prefix.length, caret + prefix.length - oldLen);
  return { text: next, caret: moved };
}
