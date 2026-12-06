import { describe, expect, it } from "vitest";
import { renderMarkdown } from "./markdown";
import type { Note } from "./notes";
import { toggleTaskAt } from "./tasks";

const mk = (over: Partial<Note>): Note => ({ id: "a1", title: "Ideas", folder: "", content: "", created: 0, updated: 0, ...over });
const EMPTY: Note[] = [mk({})];

const parse = (html: string) =>
  new DOMParser().parseFromString(`<div id="root">${html}</div>`, "text/html").getElementById("root") as HTMLElement;

const boxes = (html: string) => Array.from(parse(html).querySelectorAll("input[type=checkbox]")) as HTMLInputElement[];

describe("a task checkbox carries the offset of its own marker", () => {
  const NOTE = `# Tasks\n\n- [ ] buy milk\n- [x] call Ali\n`;

  it("puts the offset of the `[` on the box, and leaves the box tickable", () => {
    const live = boxes(renderMarkdown(NOTE, EMPTY, { tasks: "live" }));
    expect(live).toHaveLength(2);
    expect(live[0].getAttribute("data-task")).toBe(String(NOTE.indexOf("[ ]")));
    expect(live[1].getAttribute("data-task")).toBe(String(NOTE.indexOf("[x]")));
    expect(live[0].hasAttribute("disabled"), "a box the reader can act on").toBe(false);
    expect(live[1].checked, "the ticked one is drawn ticked").toBe(true);
  });

  it("keeps a box the reader did not ask to be live inert, and with no offset", () => {
    const inert = boxes(renderMarkdown(NOTE, EMPTY));
    expect(inert).toHaveLength(2);
    expect(inert.every((b) => b.hasAttribute("disabled"))).toBe(true);
    expect(inert.every((b) => !b.hasAttribute("data-task"))).toBe(true);
  });

  it("counts the offset into the note, not into the body it parsed", () => {
    const withFront = `---\ntitle: Tasks\n---\n\n- [ ] after the properties\n`;
    const [box] = boxes(renderMarkdown(withFront, EMPTY, { tasks: "live" }));
    expect(box.getAttribute("data-task")).toBe(String(withFront.indexOf("[ ]")));
  });

  it("counts the offset from the start of the note when a long note is drawn in parts", () => {
    const first = `# Tasks\n\n- [ ] one\n\n`;
    const second = `- [ ] two\n`;
    const [box] = boxes(renderMarkdown(second, EMPTY, { charOffset: first.length, tasks: "live" }));
    expect(box.getAttribute("data-task")).toBe(String((first + second).indexOf("[ ] two")));
  });

  it("numbers every box, including a nested one and one inside a quote", () => {
    const note = `- [ ] outer\n  - [ ] inner\n\n> - [x] quoted\n`;
    const live = boxes(renderMarkdown(note, EMPTY, { tasks: "live" }));
    expect(live.map((b) => b.getAttribute("data-task"))).toEqual([
      String(note.indexOf("[ ] outer")),
      String(note.indexOf("[ ] inner")),
      String(note.indexOf("[x] quoted")),
    ]);
  });

  it("draws no box for a task written inside a fence, and still numbers the next real one", () => {
    const note = "```\n- [ ] in a fence\n```\n\n- [ ] real\n";
    const live = boxes(renderMarkdown(note, EMPTY, { tasks: "live" }));
    expect(live).toHaveLength(1);
    expect(live[0].getAttribute("data-task")).toBe(String(note.indexOf("[ ] real")));
  });

  it("keeps an embedded note's boxes inert even when the host is live", () => {
    const notes = [mk({ id: "a1", title: "Host" }), mk({ id: "b2", title: "Inner", content: "- [ ] inner task\n" })];
    const live = boxes(renderMarkdown("![[Inner]]\n", notes, { tasks: "live" }));
    expect(live).toHaveLength(1);
    expect(live[0].hasAttribute("disabled"), "another note's marker is not this reader's to write").toBe(true);
    expect(live[0].hasAttribute("data-task")).toBe(false);
  });

  it("round-trips: the offset a box carries is the marker a click flips", () => {
    const note = "# Tasks\n\n- [ ] buy milk\n- [x] call Ali\n";
    const [first] = boxes(renderMarkdown(note, EMPTY, { tasks: "live" }));
    const ticked = toggleTaskAt(note, Number(first.getAttribute("data-task")));
    expect(ticked).toBe("# Tasks\n\n- [x] buy milk\n- [x] call Ali\n");
    // And the note it wrote draws the box ticked, which is what the reader sees after the click.
    const [again] = boxes(renderMarkdown(ticked as string, EMPTY, { tasks: "live" }));
    expect(again.checked).toBe(true);
  });
});

describe("a task checkbox has the words of its task as its name", () => {
  const NOTE = "# Tasks\n\n- [ ] buy **milk** and [[Bread|bread]]\n- [x] `code` and ==mark==\n  - [ ] inner\n";

  it("labels every box with its own task's words, without the markup", () => {
    const live = boxes(renderMarkdown(NOTE, EMPTY, { tasks: "live" }));
    expect(live.map((b) => b.getAttribute("aria-label"))).toEqual([
      "buy milk and bread",
      "code and mark",
      "inner",
    ]);
  });

  it("labels a box that cannot be ticked too, so the name is never missing", () => {
    const inert = boxes(renderMarkdown(NOTE, EMPTY));
    expect(inert.map((b) => b.getAttribute("aria-label"))).toEqual(["buy milk and bread", "code and mark", "inner"]);
    expect(inert.every((b) => b.hasAttribute("disabled"))).toBe(true);
  });

  it("labels an embedded note's box with the embedded note's words", () => {
    const notes = [mk({ id: "a1", title: "Host" }), mk({ id: "b2", title: "Inner", content: "- [ ] from the other note\n" })];
    const [box] = boxes(renderMarkdown("![[Inner]]\n", notes, { tasks: "live" }));
    expect(box.getAttribute("aria-label")).toBe("from the other note");
  });
});
