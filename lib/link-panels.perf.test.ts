import { describe, expect, it } from "vitest";
import { backlinks, type Note } from "./notes";
import { outboundLinks, unlinkedMentions } from "./link-panels";

/**
 * What the three link panels cost on a large library, measured through the same functions the editor
 * calls and nothing else, so this file runs unchanged against the old implementation.
 *
 * The panels are recomputed on every render of the editor, and the editor re-renders on every keystroke.
 * On a 500-note library of 5,000-character notes they cost 410 ms a render, which is the stall people
 * feel while typing. A keystroke changes one note, so the cost of a keystroke should be one note's work,
 * not the library's.
 */

/** A paragraph of the kind Ahmed writes, with one wiki link in it. */
const AR =
  "نحتاج إلى مراجعة الواجهة بالكامل قبل الإطلاق: الألوان، الخط العربي، والأيقونات، والمسافات بين العناصر في كل شاشة من الشاشات التسع. راجع [[خطة الإطلاق]] قبل الاجتماع.\n\n";

function note(i: number, chars: number, over: Partial<Note> = {}): Note {
  let s = "";
  while (s.length < chars) s += AR;
  return { id: "n" + i, title: "ملاحظة " + i, folder: "", content: s.slice(0, chars), created: 1, updated: 1, ...over };
}

function panels(notes: Note[], target: Note) {
  return { back: backlinks(notes, target), out: outboundLinks(notes, target), mentions: unlinkedMentions(notes, target) };
}

describe("the link panels over a large library", () => {
  it("costs a keystroke's worth of work, not a library scan", () => {
    const lib = Array.from({ length: 500 }, (_, i) => note(i, 5000));
    const target = lib[0];

    const coldStart = performance.now();
    panels(lib, target);
    const cold = performance.now() - coldStart;

    const warmStart = performance.now();
    panels(lib, target);
    const warm = performance.now() - warmStart;

    // One note typed into: the text of note 7 changes and its stamp moves, the other 499 are untouched.
    const typed = lib.slice();
    typed[7] = { ...typed[7], content: typed[7].content + "سطر جديد. ", updated: 2 };
    const keystrokeStart = performance.now();
    panels(typed, target);
    const keystroke = performance.now() - keystrokeStart;

    // The work really happened the first time; the numbers are printed so a slow machine shows up as a
    // slow number rather than a mystery failure.
    expect(cold).toBeGreaterThan(5);
    // 60 ms is the budget for a frame's worth of work at this size. The old implementation spent 410 ms
    // on both of these, so this is the assertion that fails before the fix.
    expect(warm, `unchanged library re-render took ${warm.toFixed(1)} ms (cold ${cold.toFixed(1)} ms)`).toBeLessThan(60);
    expect(keystroke, `one keystroke took ${keystroke.toFixed(1)} ms`).toBeLessThan(60);
  });
});
