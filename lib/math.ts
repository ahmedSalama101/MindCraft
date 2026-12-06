/** A formula as the renderer emits it, and the hydration that turns it into KaTeX.
 *
 *  KaTeX is the single heaviest thing in this reader, so it is not in the main bundle: the renderer emits
 *  a placeholder that carries the LaTeX source, and the first note that actually contains math pulls the
 *  KaTeX chunk in and replaces the placeholder's contents. That keeps `renderMarkdown` synchronous and
 *  pure (it is a function of the text, and it never awaits anything), which is what the editor and the
 *  live preview need.
 *
 *  The placeholder shows the LaTeX itself. That is what a reader expects to see for the moment before the
 *  chunk lands, it is the same text the wrapper already carries as its accessible label, and it means
 *  nothing flashes blank. The hydrated markup is the same HTML the synchronous path used to produce,
 *  from the same options, so the final state is byte-identical.
 *
 *  Output is HTML only (`output: "html"`), never MathML: the sanitiser forbids `math` on purpose (the XSS
 *  corpus carries an mXSS chain through it), and the accessibility of the formula is carried by the
 *  wrapper instead, which says `role="math"` and carries the LaTeX source as its label.
 */

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** The attribute the hydration pass looks for, and the class that marks a formula as not yet rendered. */
export const MATH_PENDING_CLASS = "math-pending";
export const MATH_TEX_ATTR = "data-tex";
export const MATH_DISPLAY_ATTR = "data-display";
/** Set on the container once every formula inside it has been hydrated. Tests and the visual harness wait
 *  on this instead of sleeping. */
export const MATH_SETTLED_ATTR = "data-math";
export const MATH_SETTLED = "settled";

/** The placeholder for one formula. `display` is the `$$…$$` form. */
export function renderMath(latex: string, display: boolean): string {
  const source = latex.trim();
  const label = esc(source);
  return `<span class="math${display ? " math-block" : ""} ${MATH_PENDING_CLASS}" role="math" aria-label="${label}" ${MATH_TEX_ATTR}="${label}" ${MATH_DISPLAY_ATTR}="${display ? "1" : "0"}">${label}</span>`;
}
