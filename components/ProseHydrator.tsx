"use client";

import { useEffect } from "react";
import { hydrateMath } from "@/lib/math-hydrate";
import { hydrateHighlight } from "@/lib/highlight-hydrate";

/** Turns the reader's placeholders into their finished form: formulas into KaTeX, fences into coloured
 *  code, both after the note has painted.
 *
 *  The renderer emits plain escaped code and a LaTeX placeholder for a formula, so opening a note never
 *  waits for either library. This mount covers every reader surface (the editor's Read mode, the
 *  assistant panel, the assist sheet), so no caller has to remember to hydrate. Work runs in an idle
 *  callback so it does not compete with the paint that just happened. */
export default function ProseHydrator() {
  useEffect(() => {
    let cancelled = false;
    const idle = (fn: () => void) =>
      typeof requestIdleCallback === "function" ? requestIdleCallback(() => fn(), { timeout: 500 }) : setTimeout(fn, 0);
    const run = () => {
      if (cancelled) return;
      idle(() => {
        if (cancelled) return;
        void hydrateMath(document.body);
        void hydrateHighlight(document.body);
      });
    };
    run();
    const observer = new MutationObserver(run);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => {
      cancelled = true;
      observer.disconnect();
    };
  }, []);
  return null;
}
