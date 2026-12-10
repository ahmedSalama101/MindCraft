import { describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { REVIEW_LIMITS, openTasksIn, planReview, weekNotes, weekStart } from "./review";

const NOW = Date.parse("2026-12-10T19:00:00Z");
const DAY = 86_400_000;
const mk = (over: Partial<Note>): Note => ({ id: "a1", title: "A note", folder: "", content: "", created: 0, updated: NOW, ...over });
const body = (chars: number) => `# Note\n\n${"lorem ipsum dolor sit amet ".repeat(Math.ceil(chars / 27)).slice(0, chars)}`;

describe("open tasks in a note", () => {
  it("reads the unchecked boxes and skips the ticked ones", () => {
    const note = mk({ content: "# T\n\n- [ ] buy milk\n- [x] call Ali\n1. [ ] send the draft\n- [X] done too\n" });
    expect(openTasksIn(note).map((t) => t.text)).toEqual(["buy milk", "send the draft"]);
  });

  it("keeps a task written in Arabic as it was written", () => {
    const note = mk({ content: "# مشروع\n\n- [ ] أشتري اللبن\n" });
    expect(openTasksIn(note)).toEqual([{ noteId: "a1", noteTitle: "A note", text: "أشتري اللبن" }]);
  });

  it("does not read example tasks out of a code block or a hidden comment", () => {
    const note = mk({ content: "```md\n- [ ] not a task\n```\n\n%%- [ ] hidden%%\n\n- [ ] real\n" });
    expect(openTasksIn(note).map((t) => t.text)).toEqual(["real"]);
  });

  it("reads a task inside a block quote, and not a bracket that is not a task", () => {
    const note = mk({ content: "> - [ ] quoted task\n\n- [ ]tight bracket\n\nSee [ ] a link\n" });
    expect(openTasksIn(note).map((t) => t.text)).toEqual(["quoted task"]);
  });
});

describe("the week a review covers", () => {
  it("counts back seven days from the moment it is opened", () => {
    expect(weekStart(NOW)).toBe(NOW - 7 * DAY);
  });

  it("keeps the notes touched in the window, newest first, and leaves the trash out", () => {
    const notes = [
      mk({ id: "old", title: "Old", updated: NOW - 9 * DAY }),
      mk({ id: "mid", title: "Mid", updated: NOW - 3 * DAY }),
      mk({ id: "new", title: "New", updated: NOW - 1000 }),
      mk({ id: "trashed", title: "Trashed", updated: NOW - 1000, deletedAt: NOW - 500 }),
    ];
    expect(weekNotes(notes, NOW).map((n) => n.id)).toEqual(["new", "mid"]);
  });
});

describe("the review plan", () => {
  it("sends nothing when nothing was written this week", () => {
    const plan = planReview([mk({ updated: NOW - 30 * DAY, content: "# Old\n\nwords" })], NOW);
    expect(plan.sources).toEqual([]);
    expect(plan.prompt).toBe("");
    expect(plan.approxTokens).toBe(0);
  });

  it("carries the notes' titles and the open tasks, and leaves the properties and comments out", () => {
    const note = mk({
      title: "Groceries",
      content: "---\ntags: private\nowner: me\n---\n\n# Groceries\n\n- [ ] buy milk\n\n%%do not send this%%\n",
    });
    const plan = planReview([note], NOW);
    expect(plan.prompt).toContain("Groceries");
    expect(plan.prompt).toContain("buy milk");
    expect(plan.prompt).toContain("OPEN TASKS");
    expect(plan.prompt).not.toContain("owner: me");
    expect(plan.prompt).not.toContain("do not send this");
    expect(plan.approxTokens).toBeGreaterThan(0);
  });

  it("caps what one note contributes instead of sending it whole", () => {
    const plan = planReview([mk({ content: body(REVIEW_LIMITS.perNoteChars * 3) })], NOW);
    expect(plan.sources).toHaveLength(1);
    expect(plan.sources[0].chars).toBe(REVIEW_LIMITS.perNoteChars);
  });

  it("keeps the newest notes and counts the ones it left out", () => {
    const notes = Array.from({ length: REVIEW_LIMITS.maxNotes + 5 }, (_, i) =>
      mk({ id: `n${i}`, title: `Note ${i}`, updated: NOW - i * 1000, content: body(300) }));
    const plan = planReview(notes, NOW);
    expect(plan.sources).toHaveLength(REVIEW_LIMITS.maxNotes);
    expect(plan.skipped).toBe(5);
    expect(plan.sources[0].title).toBe("Note 0");
  });

  it("never sends more than the total cap", () => {
    const notes = Array.from({ length: 20 }, (_, i) =>
      mk({ id: `n${i}`, title: `Note ${i}`, updated: NOW - i * 1000, content: body(REVIEW_LIMITS.perNoteChars) }));
    const plan = planReview(notes, NOW);
    expect(plan.chars).toBeLessThanOrEqual(REVIEW_LIMITS.maxChars);
    expect(plan.skipped).toBeGreaterThan(0);
  });

  it("still lists a task from a note whose text did not fit", () => {
    const notes = Array.from({ length: REVIEW_LIMITS.maxNotes + 1 }, (_, i) =>
      mk({ id: `n${i}`, title: `Note ${i}`, updated: NOW - i * 1000, content: body(300) }));
    // the oldest note is the one the note cap leaves out; its task is one line and is still reported
    notes[notes.length - 1] = { ...notes[notes.length - 1], content: `${body(300)}\n\n- [ ] renew the domain\n` };
    const plan = planReview(notes, NOW);
    expect(plan.sources.map((s) => s.noteId)).not.toContain(notes[notes.length - 1].id);
    expect(plan.tasks.map((t) => t.text)).toContain("renew the domain");
    expect(plan.prompt).toContain("renew the domain");
  });

  it("lists one task once, and stops at the task cap", () => {
    const repeated = mk({ id: "r", content: "- [ ] same thing\n- [ ] same thing\n" });
    expect(planReview([repeated], NOW).tasks).toHaveLength(1);

    const many = mk({ id: "m", content: Array.from({ length: 60 }, (_, i) => `- [ ] task ${i}`).join("\n") });
    expect(planReview([many], NOW).tasks).toHaveLength(REVIEW_LIMITS.maxTasks);
  });
});
