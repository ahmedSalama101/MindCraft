/** The one place a rescue write is let through while a failed start has every writer refusing.
 *
 *  A failed start sets that refusal so no autosave, import or Retry can write over notes this run never read
 *  (`setStoreUnreadable`, lib/store.ts). The rescue path exists for exactly that state, and its writes are
 *  the ones a person asked for by pressing a button: they go through one call at a time, and the refusal is
 *  back the moment the call settles. A named function rather than a flag the surface turns off, so the lift
 *  cannot outlive the operation it was for, and a second rescue write cannot start inside the first.
 */
import { setStoreUnreadable, storeIsUnreadable } from "./store";

let running = false;

export async function withRescueWrite<T>(fn: () => Promise<T>): Promise<T> {
  if (running) throw new Error("A rescue write is already running, so this one was not started.");
  const was = storeIsUnreadable();
  running = true;
  setStoreUnreadable(false);
  try {
    return await fn();
  } finally {
    setStoreUnreadable(was);
    running = false;
  }
}
