/** The diagram pass: every ```mermaid fence arrives from the renderer as a code block, and this replaces
 *  it with a drawn diagram after the note has painted.
 *
 *  That order is the point, and it is the same one lib/highlight-hydrate.ts uses for code and
 *  lib/math-hydrate.ts for formulas: `renderMarkdown` stays synchronous and cheap, so a note opens with
 *  all of its text immediately, and mermaid is fetched the first time a note actually has a diagram in it.
 *
 *  The code block is never thrown away. It stays inside the box, hidden while the diagram is showing and
 *  brought back - with a visible reason - when the source cannot be drawn. A diagram that mermaid refuses
 *  therefore costs the reader the diagram and nothing else: the note around it still reads, and the text
 *  they wrote is still on screen to fix.
 */
import {
  BLOCK_CLASS,
  DIAGRAM_CLASS,
  ERROR_CLASS,
  MAX_MERMAID_CHARS,
  STATE_ATTR,
  STATE_ERROR,
  STATE_PENDING,
  STATE_SETTLED,
  THEME_ATTR,
  renderDiagram,
  supportsAdoptedStyles,
} from "./mermaid";

/** The theme the app is painting right now: `light` is a class on <html> (lib/theme.ts), dark is the
 *  default, so the absence of the class is dark. */
function currentTheme(): string {
  return document.documentElement.classList.contains("light") ? "light" : "dark";
}

let counter = 0;

/** A fresh id per diagram: mermaid writes it into the SVG and scopes the rules it produces to it. */
function nextId(): string {
  counter += 1;
  return `mc-mermaid-${counter}`;
}

/** The first line of an error, bounded. Mermaid's parse errors are several lines of grammar detail; the
 *  reader needs the first one, and a hostile note must not be able to write a wall of text into the page. */
function reason(err: unknown): string {
  const text = err instanceof Error ? err.message : String(err);
  const first = text.split("\n").find((line) => line.trim() !== "") ?? text;
  return first.trim().slice(0, 300);
}

/** The box that stands in for the fence: the diagram, the code block it came from, and room for the
 *  reason when there is one. */
function box(pre: HTMLElement, theme: string): HTMLElement {
  const container = document.createElement("div");
  container.className = BLOCK_CLASS;
  container.setAttribute(STATE_ATTR, STATE_PENDING);
  container.setAttribute(THEME_ATTR, theme);
  const diagram = document.createElement("div");
  diagram.className = DIAGRAM_CLASS;
  diagram.setAttribute("aria-busy", "true");
  pre.replaceWith(container);
  pre.hidden = true;
  container.append(diagram, pre);
  return container;
}

/** Back to the code block, with the reason above it. */
function fallBack(container: HTMLElement, pre: HTMLElement, diagram: HTMLElement, why: string): false {
  diagram.replaceChildren();
  diagram.removeAttribute("aria-busy");
  container.querySelector(`.${ERROR_CLASS}`)?.remove();
  const note = document.createElement("p");
  note.className = ERROR_CLASS;
  note.textContent = `Diagram error: ${why}`;
  container.insertBefore(note, pre);
  pre.hidden = false;
  container.setAttribute(STATE_ATTR, STATE_ERROR);
  return false;
}

/** Draws one box. True when a diagram is showing, false when the code block is. */
async function draw(container: HTMLElement, theme: string): Promise<boolean> {
  const pre = container.querySelector("pre");
  const diagram = container.querySelector<HTMLElement>(`.${DIAGRAM_CLASS}`);
  if (!pre || !diagram) return false;
  const source = container.querySelector("code")?.textContent ?? "";
  container.querySelector(`.${ERROR_CLASS}`)?.remove();
  container.setAttribute(STATE_ATTR, STATE_PENDING);
  diagram.setAttribute("aria-busy", "true");
  if (!source.trim()) return fallBack(container, pre, diagram, "the fence is empty");
  if (source.length > MAX_MERMAID_CHARS) {
    return fallBack(container, pre, diagram, `the diagram is longer than ${MAX_MERMAID_CHARS} characters`);
  }
  if (!supportsAdoptedStyles()) return fallBack(container, pre, diagram, "this browser cannot style a diagram");
  try {
    diagram.innerHTML = await renderDiagram(source, theme === "light", nextId());
  } catch (err) {
    return fallBack(container, pre, diagram, reason(err));
  }
  diagram.removeAttribute("aria-busy");
  pre.hidden = true;
  container.setAttribute(STATE_ATTR, STATE_SETTLED);
  container.setAttribute(THEME_ATTR, theme);
  return true;
}

/** Draws every diagram under `root`, in reading order. Resolves to the number of diagrams it drew.
 *  Safe to call again: a box that is already showing a diagram for this theme is left alone, and a box
 *  that failed is not retried on every pass - only a theme switch or a re-render gives it another go. */
export async function hydrateMermaid(root: ParentNode): Promise<number> {
  const theme = currentTheme();
  const todo: HTMLElement[] = [];
  for (const code of Array.from(root.querySelectorAll<HTMLElement>("pre > code.language-mermaid"))) {
    const pre = code.closest("pre");
    if (!pre || pre.closest(`[${STATE_ATTR}]`)) continue;
    todo.push(box(pre, theme));
  }
  for (const container of Array.from(root.querySelectorAll<HTMLElement>(`[${STATE_ATTR}="${STATE_SETTLED}"]`))) {
    if (container.getAttribute(THEME_ATTR) !== theme) todo.push(container);
  }
  let drawn = 0;
  for (const container of todo) {
    if (await draw(container, theme)) drawn += 1;
  }
  return drawn;
}
