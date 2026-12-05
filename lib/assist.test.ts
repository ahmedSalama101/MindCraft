import { describe, expect, it } from "vitest";
import { EditConflict, assistRefusal, editIfUnchanged, seenOf, withAssistText } from "./assist";
import type { Note } from "./notes";
import type { Workspace } from "./store";

const mk = (over: Partial<Note> = {}): Note => ({ id: "a1", title: "Ideas", folder: "", content: "my own words", created: 1, updated: 5, ...over });

describe("an AI result is applied only to the note the person asked about", () => {
  it("refuses when the text changed after the request", () => {
    const asked = mk();
    const now = { ...asked, content: "my own words, plus what I typed", updated: 6 };
    expect(assistRefusal(now, seenOf(asked))).toMatch(/changed while the AI was working/);
  });

  it("refuses when only the updated time moved", () => {
    const asked = mk();
    expect(assistRefusal({ ...asked, updated: 9 }, seenOf(asked))).toMatch(/changed while the AI was working/);
  });

  it("allows the result when nothing moved", () => {
    const asked = mk();
    expect(assistRefusal(mk(), seenOf(asked))).toBeNull();
  });
});

describe("adding the AI result to a note", () => {
  it("keeps every word the person wrote, at the top and at the end", () => {
    expect(withAssistText("body text", "> summary\n\n", "top")).toBe("> summary\n\nbody text");
    expect(withAssistText("body text\n\n", "\n\n## Tasks\n- [ ] one\n", "end")).toBe("body text\n\n## Tasks\n- [ ] one\n");
  });

  it("never returns a note that dropped the original text", () => {
    const body = "one\ntwo\nthree";
    for (const where of ["top", "end"] as const) expect(withAssistText(body, "AI", where)).toContain("one\ntwo\nthree");
  });
});

describe("the write itself refuses a note that moved while the AI was working", () => {
  const ws = (note: Note): Workspace => ({ notes: [note], folders: [] });

  it("refuses when the note changed during the await, even though the check before it passed", async () => {
    let stored = ws(mk());
    // the check the person sees runs before the version write and finds nothing wrong
    expect(assistRefusal(stored.notes[0], seenOf(mk()))).toBeNull();
    // then the note changes while that write is in flight
    const writeVersion = async () => { stored = ws({ ...mk(), content: "typed while waiting", updated: 6 }); };
    await writeVersion();
    const apply = () => editIfUnchanged(stored, "a1", seenOf(mk()), (n) => ({ ...n, content: "AI result" }), 100);
    expect(apply).toThrow(EditConflict);
    expect(stored.notes[0].content).toBe("typed while waiting");
  });

  it("applies the change and stamps the write when nothing moved", () => {
    const next = editIfUnchanged(ws(mk()), "a1", seenOf(mk()), (n) => ({ ...n, content: "AI result" }), 100);
    expect(next.notes[0].content).toBe("AI result");
    expect(next.notes[0].updated).toBe(100);
    expect(next.notes[0].created).toBe(1);
  });

  it("refuses when the stored text differs even though the timestamp matches", () => {
    // two writes can land in the same millisecond, and then the timestamp says nothing at all
    const seen = seenOf(mk());
    const sameMillisecond = { ...mk(), content: "somebody else's text", updated: 5 };
    expect(() => editIfUnchanged(ws(sameMillisecond), "a1", seen, (n) => ({ ...n, content: "AI result" }), 100)).toThrow(EditConflict);
    expect(ws(sameMillisecond).notes[0].content).toBe("somebody else's text");
  });

  it("refuses a note that is no longer in the workspace", () => {
    expect(() => editIfUnchanged({ notes: [], folders: [] }, "a1", seenOf(mk()), (n) => n, 100)).toThrow(EditConflict);
  });
});
