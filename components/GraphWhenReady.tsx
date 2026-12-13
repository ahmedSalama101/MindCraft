"use client";
import { useEffect, useState, type ComponentProps } from "react";
import Graph from "./Graph";

/** The graph tab answers the tap, then the graph appears.
 *
 *  Opening it was a second of nothing: the model is built and laid out during the render that follows the tap,
 *  which measured 1064ms to the first canvas frame at four hundred notes with the CPU throttled six times, and
 *  the work grows with the notebook. So the tab is drawn at once with a line saying what is happening, and the
 *  graph itself is mounted two animation frames later - after that paint, not on a guessed timer. The graph's
 *  own first frame then draws the positions it remembers for this notebook, and the layout settles from there.
 */
export default function GraphWhenReady(props: ComponentProps<typeof Graph>) {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let second = 0;
    const first = requestAnimationFrame(() => { second = requestAnimationFrame(() => setReady(true)); });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, []);
  if (!ready) {
    return (
      <div className="flex h-full w-full items-center justify-center p-8 text-center text-sm text-dim" data-testid="graph-warming">
        Laying out the graph…
      </div>
    );
  }
  return <Graph {...props} />;
}
