import { norm } from "@/lib/notes";
import type { CommandDef } from "./types";
import { labelFor, type Binding } from "./keymap";

/** The palette's matching rules, as functions.
 *
 *  The palette is the one place a person types three letters and expects the thing they meant, so the
 *  ordering has to be predictable and testable rather than whatever `includes` happened to return. Every
 *  rule here is a tier: a match that starts the label beats one in the middle, which beats one that only
 *  appears in the hint, which beats a loose subsequence. Within a tier the order the caller gave is kept,
 *  so the same query always produces the same list.
 */

export type PaletteItem = {
  /** Stable identity, so React keys do not change between renders. */
  key: string;
  label: string;
  hint?: string;
  /** The shortcut as a person types it, when the command has one. */
  shortcut?: string | null;
};

/** The tiers, best first. Exported so a test can name them instead of asserting magic numbers. */
export const TIER = {
  exact: 0,
  prefix: 1,
  word: 2,
  contains: 3,
  hint: 4,
  subsequence: 5,
} as const;

const words = (label: string) => label.split(/[\s\-_/·]+/).filter(Boolean);

/** True when every character of `query` appears in `text`, in order. The last-resort tier: it is how
 *  "nwnt" finds "New note", and it is deliberately ranked below everything else so it never pushes a
 *  real match off the list. */
export function isSubsequence(text: string, query: string): boolean {
  if (!query) return true;
  let at = 0;
  for (const ch of query) {
    at = text.indexOf(ch, at);
    if (at === -1) return false;
    at += ch.length;
  }
  return true;
}

/** The tier a single item matches at, or null when it does not match at all. */
export function tierOf(item: { label: string; hint?: string }, query: string): number | null {
  const q = norm(query);
  if (!q) return TIER.exact;
  const label = norm(item.label);
  if (label === q) return TIER.exact;
  if (label.startsWith(q)) return TIER.prefix;
  if (words(label).some((w) => w.startsWith(q))) return TIER.word;
  if (label.includes(q)) return TIER.contains;
  if (item.hint && norm(item.hint).includes(q)) return TIER.hint;
  if (isSubsequence(label, q)) return TIER.subsequence;
  return null;
}

/** Filters and orders the items for a query. An empty query keeps the caller's order, so the palette
 *  opens on the list the app chose to show first. */
export function rank<T extends { label: string; hint?: string }>(items: readonly T[], query: string, limit = 50): T[] {
  const scored: { item: T; tier: number; at: number }[] = [];
  for (let at = 0; at < items.length; at++) {
    const tier = tierOf(items[at], query);
    if (tier === null) continue;
    scored.push({ item: items[at], tier, at });
  }
  scored.sort((a, b) => (a.tier === b.tier ? a.at - b.at : a.tier - b.tier));
  return scored.slice(0, Math.max(limit, 0)).map((s) => s.item);
}

/** Moves the highlighted row, wrapping at both ends. Clamping at the edges makes the arrow keys feel
 *  broken once the list is longer than the visible area; wrapping is what a command palette does. */
export function moveSelection(index: number, delta: number, length: number): number {
  if (length <= 0) return 0;
  const from = Math.min(Math.max(index, 0), length - 1);
  return (from + (delta % length) + length) % length;
}

/** Turns registered commands into palette rows, with the shortcut the binding table gives each one. The
 *  label comes from the command, so the palette, the undo history and the menu cannot drift apart. */
export function itemsFromCommands<S>(commands: readonly CommandDef<S>[], bindings?: Binding[]): PaletteItem[] {
  return commands.map((command) => ({
    key: "c:" + command.id,
    label: command.label,
    hint: command.id,
    shortcut: bindings ? labelFor(command.id, bindings) : null,
  }));
}
