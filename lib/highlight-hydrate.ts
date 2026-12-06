/** The colouring pass: every fence arrives from the renderer as escaped text, and this turns it into
 *  coloured markup after the note has been painted.
 *
 *  That order is the point. `renderMarkdown` stays synchronous, pure and cheap, so a code-heavy note opens
 *  immediately with all of its text; the grammars load on demand, one per language the note actually uses,
 *  and each block is marked settled as it is coloured. A grammar that will not load leaves its block as
 *  escaped text, which is still the whole code, so nothing is ever lost.
 */
import { highlightCode, isHighlightable } from "./highlight";

/** Set by the renderer on every `<pre>`: "pending" while the block is still plain, "settled" once it is
 *  coloured (or once it is known that it never will be). Tests and the visual harness wait on this. */
export const HL_ATTR = "data-hl";
export const HL_PENDING = "pending";
export const HL_SETTLED = "settled";

const LANGUAGE = /language-([a-z0-9][a-z0-9_-]{0,19})/;

/** Colours every pending block under `root`, in reading order. Resolves to the number of blocks it
 *  actually highlighted. Safe to call again: settled blocks are not selected. */
export async function hydrateHighlight(root: ParentNode): Promise<number> {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(`pre[${HL_ATTR}="${HL_PENDING}"]`));
  let coloured = 0;
  for (const pre of blocks) {
    const code = pre.querySelector("code");
    if (!code) {
      pre.setAttribute(HL_ATTR, HL_SETTLED);
      continue;
    }
    const lang = code.className.match(LANGUAGE)?.[1] ?? "";
    if (!isHighlightable(lang)) {
      // nothing to load and nothing to colour: the block is finished as it stands
      pre.setAttribute(HL_ATTR, HL_SETTLED);
      continue;
    }
    const { html } = await highlightCode(code.textContent ?? "", lang);
    code.innerHTML = html;
    pre.setAttribute(HL_ATTR, HL_SETTLED);
    coloured += 1;
  }
  return coloured;
}
