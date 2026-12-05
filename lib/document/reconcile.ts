import { contentId } from "./id";
import type { Block, BlockId } from "./types";

/** Keeps block identity across a text edit.
 *
 *  The editor still edits a note as text, so every keystroke can re-parse the note. Without a rule the
 *  parse mints fresh ids and every claim about stable block identity is false. This reconciles the
 *  previous block list with the newly parsed one, and the tie-break order is fixed so the result is
 *  deterministic:
 *
 *  1. Unchanged block, same position: identical body at the same index keeps its id.
 *  2. Moved block: identical body at any other index keeps its id, nearest index first (ties go to the
 *     lower index).
 *  3. Edited in place: the same position, with the same block type, whose previous block is still
 *     unclaimed keeps its id, which is how typing inside a paragraph does not change its identity. The
 *     type has to match: a block that changed both position and kind is a delete plus an insert, and
 *     the retired id is not handed to the new block.
 *  4. Everything else is new: a minted id from the block body, with a numeric suffix if that id is
 *     already taken. The ids of blocks that disappeared are added to the taken set first, so the id of
 *     a deleted block is never reused.
 *
 *  Consequences worth stating: a split keeps the id on the first half and mints one for the second; a
 *  merge keeps the id at that position and retires the other; a pure reorder keeps every id.
 */
export function reconcileBlocks(previous: Block[], next: Block[]): Block[] {
  const bodyOf = (b: Block) => b.raw.slice(b.lead.length);
  const claimed = new Set<number>();
  const ids: (BlockId | null)[] = next.map(() => null);

  // 1. unchanged, same position
  for (let i = 0; i < next.length; i++) {
    const p = previous[i];
    if (p && !claimed.has(i) && bodyOf(p) === bodyOf(next[i])) {
      ids[i] = p.id;
      claimed.add(i);
    }
  }

  // 2. moved, nearest unclaimed index first
  for (let i = 0; i < next.length; i++) {
    if (ids[i]) continue;
    let best = -1;
    for (let j = 0; j < previous.length; j++) {
      if (claimed.has(j)) continue;
      if (bodyOf(previous[j]) !== bodyOf(next[i])) continue;
      if (best === -1 || Math.abs(j - i) < Math.abs(best - i)) best = j;
    }
    if (best !== -1) {
      ids[i] = previous[best].id;
      claimed.add(best);
    }
  }

  // 3. edited in place
  for (let i = 0; i < next.length; i++) {
    if (ids[i]) continue;
    const p = previous[i];
    if (p && !claimed.has(i) && p.type === next[i].type) {
      ids[i] = p.id;
      claimed.add(i);
    }
  }

  // 4. new blocks; a deleted block's id is never handed out again
  const taken = new Set<BlockId>(previous.map((b) => b.id));
  return next.map((b, i) => {
    let id = ids[i];
    if (!id) {
      const base = contentId(bodyOf(b));
      id = base;
      let n = 1;
      while (taken.has(id)) id = `${base}-${++n}`;
    }
    taken.add(id);
    return { ...b, id };
  });
}
