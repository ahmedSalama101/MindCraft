/** RegExps built from a small key, kept instead of rebuilt.
 *
 *  The same shape as the formatter a date used to build per call: `new RegExp(...)` compiles a pattern every
 *  time it is evaluated, and a few of those sat on the keystroke path - the pattern that decides whether a
 *  note is mentioned by its title, and the per-key patterns that read a note's own properties. The key is the
 *  pattern itself, so a hit is exact.
 *
 *  A `g` or `y` pattern is never shared: those carry `lastIndex` state, and two callers sharing one would read
 *  each other's position. Those are still built per call, which is the safe default.
 *
 *  The cache is bounded because a notebook can carry arbitrary property keys and arbitrary note titles. */
const MAX = 400;
const cache = new Map<string, RegExp>();

export function cachedRegExp(source: string, flags = ""): RegExp {
  if (flags.includes("g") || flags.includes("y")) return new RegExp(source, flags);
  const key = `${flags}\u0000${source}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const built = new RegExp(source, flags);
  if (cache.size >= MAX) cache.clear();
  cache.set(key, built);
  return built;
}
