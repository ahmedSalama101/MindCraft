"use client";

import { useEffect } from "react";
import { hydrateAttachments } from "@/lib/attach-hydrate";
import { hydrateMath } from "@/lib/math-hydrate";
import { hydrateHighlight } from "@/lib/highlight-hydrate";
import { hydrateMermaid } from "@/lib/mermaid-hydrate";

/** Turns the reader's placeholders into their finished form: formulas into KaTeX, fences into coloured
 *  code, a ```mermaid fence into a diagram, all after the note has painted.
 *
 *  The renderer emits plain escaped code and a LaTeX placeholder for a formula, so opening a note never
 *  waits for either library, and mermaid is not fetched at all until a note has a diagram in it. This
 *  mount covers every reader surface (the editor's Read mode, the assistant panel, the assist sheet), so
 *  no caller has to remember to hydrate. Work runs in an idle callback so it does not compete with the
 *  paint that just happened. */
export default function ProseHydrator() {
  useEffect(() => {
    let cancelled = false;
    const idle = (fn: () => void) =>
      typeof requestIdleCallback === "function" ? requestIdleCallback(() => fn(), { timeout: 500 }) : setTimeout(fn, 0);
    const run = () => {
      if (cancelled) return;
      idle(() => {
        if (cancelled) return;
        hydrateAttachments(document.body);
        void hydrateMath(document.body);
        void hydrateHighlight(document.body);
        void hydrateMermaid(document.body);
      });
    };
    run();
    const observer = new MutationObserver(run);
    observer.observe(document.body, { childList: true, subtree: true });
    // A theme switch is a class on <html> and nothing else: the note is not re-rendered, so a diagram
    // drawn for the other theme has to be told to draw again. Everything else here is theme-independent.
    const theme = new MutationObserver(run);
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => {
      cancelled = true;
      observer.disconnect();
      theme.disconnect();
    };
  }, []);
  return null;
}
