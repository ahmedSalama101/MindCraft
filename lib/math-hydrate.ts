/** The KaTeX side of a formula: loaded on demand, once, the first time a note contains math.
 *
 *  `renderMath` writes a placeholder synchronously; this replaces the contents of every placeholder it
 *  finds and marks the container settled. The KaTeX options here are the same options the synchronous
 *  renderer used, so the result is the same HTML it would have produced inline.
 *
 *  A formula that does not parse becomes a visible, inline error that carries the source, so a typo is
 *  something the reader can see and fix rather than a blank spot or a thrown exception.
 */
import { MATH_DISPLAY_ATTR, MATH_PENDING_CLASS, MATH_SETTLED, MATH_SETTLED_ATTR, MATH_TEX_ATTR } from "./math";

type Katex = typeof import("katex").default;

let katexPromise: Promise<Katex> | null = null;

/** The KaTeX chunk, fetched once per page. The stylesheet and its fonts are bundled with the app (see
 *  app/layout.tsx), so this loads code only: nothing here reaches the network for a stylesheet or a font. */
function loadKatex(): Promise<Katex> {
  katexPromise ??= import("katex").then((mod) => mod.default);
  return katexPromise;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

/** Renders every placeholder under `root`, and marks each container that had one as settled.
 *  Resolves to the number of formulas hydrated. Safe to call again: hydrated spans no longer match. */
export async function hydrateMath(root: ParentNode): Promise<number> {
  const pending = Array.from(root.querySelectorAll<HTMLElement>(`span.math.${MATH_PENDING_CLASS}[${MATH_TEX_ATTR}]`));
  if (pending.length === 0) return 0;
  const katex = await loadKatex();
  for (const el of pending) {
    const source = el.getAttribute(MATH_TEX_ATTR) ?? "";
    const display = el.getAttribute(MATH_DISPLAY_ATTR) === "1";
    try {
      el.innerHTML = katex.renderToString(source, {
        displayMode: display,
        output: "html",
        throwOnError: true,
        trust: false,
        strict: "ignore",
        maxSize: 50,
        maxExpand: 1000,
        globalGroup: false,
      });
      el.classList.remove(MATH_PENDING_CLASS);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      el.classList.remove(MATH_PENDING_CLASS);
      el.classList.add("math-error");
      el.setAttribute("title", message);
      el.textContent = source;
    }
    const container = el.closest(".prose-md") ?? el.parentElement;
    if (container) container.setAttribute(MATH_SETTLED_ATTR, MATH_SETTLED);
  }
  return pending.length;
}
