import { beforeEach, describe, expect, it } from "vitest";
import { backlinks, type Note } from "./notes";
import { outboundLinks, unlinkedMentions } from "./link-panels";
import { resetLinkCache } from "./link-cache";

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
  beforeEach(resetLinkCache);

  /** The cost this test exists for: on a library that has not changed, a second render used to redo the
   *  whole scan. It was 410 ms per render at this size and it ran on every keystroke. */
  it("does not redo the library scan when no note has changed", () => {
    const lib = Array.from({ length: 500 }, (_, i) => note(i, 5000));
    const target = lib[0];

    const coldStart = performance.now();
    panels(lib, target);
    const cold = performance.now() - coldStart;

    const warmStart = performance.now();
    panels(lib, target);
    const warm = performance.now() - warmStart;

    expect(cold).toBeGreaterThan(5); // the work was really done once
    expect(warm).toBeLessThan(cold / 5);
    expect(warm).toBeLessThan(60);
  });
});

describe("the link cache invalidates", () => {
  beforeEach(resetLinkCache);

  it("re-reads a note whose content changed", () => {
    const target = note(0, 200, { title: "خطة الإطلاق" });
    const linker = note(1, 200, { content: "لا رابط هنا بعد." });
    const lib = [target, linker];
    expect(backlinks(lib, target)).toEqual([]);

    lib[1] = { ...linker, content: "الآن: [[خطة الإطلاق]]", updated: 2 };
    expect(backlinks(lib, target).map((n) => n.id)).toEqual(["n1"]);
  });

  it("follows a rename of the note that is linked to", () => {
    const target = note(0, 200, { title: "خطة الإطلاق" });
    const linker = note(1, 200, { content: "راجع [[خطة الإطلاق]]" });
    const lib = [target, linker];
    expect(backlinks(lib, target).map((n) => n.id)).toEqual(["n1"]);

    const renamed = { ...target, title: "خطة الإطلاق الثانية", updated: 2 };
    expect(backlinks([renamed, linker], renamed)).toEqual([]);
  });

  it("drops a deleted note and takes it back on restore", () => {
    const target = note(0, 200, { title: "خطة الإطلاق" });
    const linker = note(1, 200, { content: "راجع [[خطة الإطلاق]]" });
    expect(backlinks([target, linker], target).map((n) => n.id)).toEqual(["n1"]);

    // Trash removes the row from the library the panels see, and stamps it.
    const trashed = { ...linker, deletedAt: 5, updated: 5 };
    expect(backlinks([target], target)).toEqual([]);

    // Restore puts it back with a new stamp, so it is re-read rather than served from the cache.
    const restored = { ...trashed, deletedAt: undefined, updated: 6 };
    expect(backlinks([target, restored], target).map((n) => n.id)).toEqual(["n1"]);
  });

  it("counts a mention once the note is added and stops counting it when the text no longer says it", () => {
    const target = note(0, 200, { title: "خطة الإطلاق" });
    const other = note(2, 200, { content: "انظر خطة الإطلاق قبل الاجتماع." });
    expect(unlinkedMentions([target, other], target).map((n) => n.id)).toEqual(["n2"]);

    const edited = { ...other, content: "انظر الخطة قبل الاجتماع.", updated: 2 };
    expect(unlinkedMentions([target, edited], target)).toEqual([]);
  });

  it("does not count a mention that is only inside a link or inside code", () => {
    const target = note(0, 200, { title: "خطة الإطلاق" });
    const linked = note(3, 200, { content: "راجع [[خطة الإطلاق]]" });
    const coded = note(4, 200, { content: "`خطة الإطلاق` داخل كود" });
    expect(unlinkedMentions([target, linked, coded], target)).toEqual([]);
  });

  it("reads outbound links in order, once each", () => {
    const a = note(0, 200, { title: "أ" });
    const b = note(1, 200, { title: "ب" });
    const self = note(2, 200, { content: "[[ب]] ثم [[أ]] ثم [[ب]] ثم [[غير موجودة]]" });
    expect(outboundLinks([a, b, self], self).map((l) => l.title)).toEqual(["ب", "أ", "غير موجودة"]);
  });
});
