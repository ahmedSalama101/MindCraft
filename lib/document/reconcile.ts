import { parseMarkdown } from "./parse";
import type { Block, BlockId, Document } from "./types";

/** Keeps block identity across a text edit, exactly as ADR-0008's id-continuity rule states.
 *
 *  The editor edits a note as text, so every edit is a re-parse. Without this the parse would hand out
 *  fresh ids and every claim about stable block identity would be false. The rule is a pure function
 *  with no randomness and no judgement:
 *
 *  1. Parse the new text into candidate blocks and compare `raw`, ignoring `lead`.
 *  2. Exact matches first: the longest common subsequence of old and new blocks by (type, raw). Matched
 *     pairs keep the old id. Ties go to the pairs earliest in old order, then earliest in new order.
 *  3. Each gap between matched pairs (and before the first, after the last) holds unmatched old and new
 *     blocks. Within a gap, take the longest common subsequence by `type` only; those pairs are an edit
 *     in place and keep the old id. Ties: earliest old index, then earliest new index.
 *  4. Every remaining new block gets a fresh id from the document's monotonic `nextId`. Every remaining
 *     old block is retired. The counter only increases, so a retired id is never reused.
 *  5. Moves are not detected on their own: a moved block that changed is retired and gets a new id, and
 *     a moved block that is byte-identical matches in step 2 only if the relative order is preserved.
 *  6. Split: the first piece keeps the id, the rest are new. Merge: the first block's id is kept, the
 *     others are retired.
 *  7. Identical duplicate blocks match in order, earliest first.
 *  8. Parsing a fresh text (no old document) assigns ids in document order from the counter.
 */
export function lcs(a: string[], b: string[]): [number, number][] {
  const n = a.length;
  const m = b.length;
  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  // The ADR's tie-break is the lexicographically smallest list of matched pairs, old index first then
  // new index. That is not a greedy walk: it means taking the earliest old index that can still be
  // matched at this length, and then the earliest new index for it. A tie must never advance the old
  // side past a block that could have matched.
  const pairs: [number, number][] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m && dp[i][j] > 0) {
    let found = false;
    for (let oi = i; oi < n && !found; oi++) {
      for (let nj = j; nj < m; nj++) {
        if (a[oi] !== b[nj]) continue;
        if (dp[oi][nj] !== dp[i][j]) continue;
        if (dp[oi + 1][nj + 1] !== dp[i][j] - 1) continue;
        pairs.push([oi, nj]);
        i = oi + 1;
        j = nj + 1;
        found = true;
        break;
      }
    }
    if (!found) break;
  }
  return pairs;
}

const bodyOf = (b: Block) => b.raw.slice(b.lead.length);

export function reconcileDocument(previous: Document, nextText: string): Document {
  const next = parseMarkdown(nextText);
  const oldBlocks = previous.blocks;
  const newBlocks = next.blocks;
  const ids: (BlockId | null)[] = newBlocks.map(() => null);
  const oldTaken = new Set<number>();
  const newTaken = new Set<number>();

  // 2. exact matches by (type, raw)
  const exact = lcs(
    oldBlocks.map((b) => `${b.type}\u0000${bodyOf(b)}`),
    newBlocks.map((b) => `${b.type}\u0000${bodyOf(b)}`),
  );
  for (const [i, j] of exact) {
    ids[j] = oldBlocks[i].id;
    oldTaken.add(i);
    newTaken.add(j);
  }

  // 3. inside each gap, matches by type only are edits in place
  const bounds: [number, number, number, number][] = [];
  let oi = 0;
  let ni = 0;
  for (const [i, j] of [...exact, [oldBlocks.length, newBlocks.length] as [number, number]]) {
    bounds.push([oi, i, ni, j]);
    oi = i + 1;
    ni = j + 1;
  }
  for (const [oldStart, oldEnd, newStart, newEnd] of bounds) {
    const oldIdx: number[] = [];
    for (let i = oldStart; i < oldEnd; i++) if (!oldTaken.has(i)) oldIdx.push(i);
    const newIdx: number[] = [];
    for (let j = newStart; j < newEnd; j++) if (!newTaken.has(j)) newIdx.push(j);
    if (oldIdx.length === 0 || newIdx.length === 0) continue;
    const typePairs = lcs(
      oldIdx.map((i) => oldBlocks[i].type),
      newIdx.map((j) => newBlocks[j].type),
    );
    for (const [p, q] of typePairs) {
      const oldI = oldIdx[p];
      const newJ = newIdx[q];
      ids[newJ] = oldBlocks[oldI].id;
      oldTaken.add(oldI);
      newTaken.add(newJ);
    }
  }

  // 4. mint the rest from the counter; a retired id is never handed out again
  let counter = previous.nextId;
  const blocks = newBlocks.map((b, j) => ({ ...b, id: ids[j] ?? `b${counter++}` }));
  return { ...next, blocks, nextId: counter };
}
