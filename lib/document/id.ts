/** Block identity is derived from a block's own source, so the same text always yields the same id and
 *  a different text cannot silently inherit one. FNV-1a, base 36. */
export function contentId(body: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < body.length; i++) {
    h ^= body.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `b${h.toString(36)}`;
}
