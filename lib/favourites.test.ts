import { beforeEach, describe, expect, it } from "vitest";
import type { Note } from "./notes";
import { restoreNote, softDelete } from "./trash";
import { BOOKMARKS_FOLDER, favouriteAt, favouriteCount, favouriteGroups, favouritedNotes, isBookmark, isFavourite } from "./favourites";
import { clearDocs, writeDoc } from "./store";
import { createSpace, ensureSpaces, liveSpaces, loadSpace, workspaceKey } from "./spaces";
import { resetSettings } from "./settings";

const note = (over: Partial<Note> = {}): Note => ({
  id: "note0001", title: "Alpha", folder: "", content: "# Alpha\n", created: 1, updated: 1, ...over,
});

beforeEach(async () => {
  await clearDocs();
  await resetSettings();
});

describe("what counts as a favourite", () => {
  it("reads a note written before favourites existed as not one", () => {
    // The field is absent on every note written before it, and absent is not a favourite. Zero and a
    // broken number are the same answer: a moment has to be a real one.
    expect(isFavourite(note())).toBe(false);
    expect(isFavourite(note({ favouritedAt: 0 }))).toBe(false);
    expect(isFavourite(note({ favouritedAt: Number.NaN }))).toBe(false);
    expect(favouriteAt(note({ favouritedAt: 0 }))).toBeUndefined();
  });

  it("reads a stamped note as one, and gives back the moment", () => {
    expect(isFavourite(note({ favouritedAt: 500 }))).toBe(true);
    expect(favouriteAt(note({ favouritedAt: 500 }))).toBe(500);
  });
});

describe("the favourites list", () => {
  it("is newest first, and a tie is broken by title so the order cannot move between renders", () => {
    const list = favouritedNotes([
      note({ id: "note000a", title: "Zeta", favouritedAt: 100 }),
      note({ id: "note000b", title: "Alpha", favouritedAt: 300 }),
      note({ id: "note000c", title: "Beta", favouritedAt: 100 }),
      note({ id: "note000d", title: "Not one" }),
    ]);
    expect(list.map((n) => n.id)).toEqual(["note000b", "note000c", "note000a"]);
  });

  it("leaves a trashed favourite out, and brings it back with its own moment when it is restored", () => {
    // A star on a note in the trash would be a row that leads nowhere. The mark is kept on the record, so
    // restoring the note puts it back where it was in the list instead of at the top.
    const favourited = note({ favouritedAt: 200 });
    const trashed = softDelete([favourited], "note0001", 900);
    expect(favouritedNotes(trashed)).toEqual([]);

    const back = restoreNote(trashed, "note0001").notes;
    expect(favouritedNotes(back).map((n) => n.id)).toEqual(["note0001"]);
    expect(favouritedNotes(back)[0].favouritedAt).toBe(200);
  });

  it("splits into notes and bookmarks by the folder, not by a second flag", () => {
    // A bookmark is a note in the Bookmarks folder, so favouriting one is the same act as favouriting any
    // note, and the section a row lands in is decided by the folder it is in right now.
    const list = [
      note({ id: "note0001", title: "Plain", favouritedAt: 100 }),
      note({ id: "book0001", title: "A link", folder: BOOKMARKS_FOLDER, content: "https://example.com", favouritedAt: 200 }),
      note({ id: "book0002", title: "Another link", folder: BOOKMARKS_FOLDER, content: "https://example.org", favouritedAt: 300 }),
    ];
    const groups = favouriteGroups(list);
    expect(groups.notes.map((n) => n.id)).toEqual(["note0001"]);
    expect(groups.bookmarks.map((n) => n.id)).toEqual(["book0002", "book0001"]);
    expect(isBookmark(list[1])).toBe(true);
    expect(isBookmark(list[0])).toBe(false);
    // The two sections together are the list, in the same order, with nothing lost and nothing twice.
    expect(favouriteCount(list)).toBe(3);
  });

  it("is empty for a notebook with no favourites", () => {
    expect(favouriteGroups([note(), note({ id: "note0002", title: "Beta" })])).toEqual({ notes: [], bookmarks: [] });
    expect(favouriteCount([])).toBe(0);
  });
});

/** A device that has started once: one default space. Ids are 4-32 characters because that is what the
 *  note reader accepts; a shorter one is repaired to a fresh id on load, which is a different note. */
async function started() {
  const result = await ensureSpaces();
  if (result.status !== "ready") throw new Error(`the device did not start: ${result.status}`);
  return liveSpaces(result.spaces)[0];
}

describe("a favourite belongs to the note, so it goes where the note goes", () => {
  it("is not in another space's list", async () => {
    const home = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");

    await writeDoc(workspaceKey(home.id), { notes: [note({ id: "note0001", favouritedAt: 100 })], folders: [] });
    await writeDoc(workspaceKey(made.space.id), { notes: [note({ id: "work0001", title: "Work only" })], folders: [] });

    const homeLoad = await loadSpace(home.id);
    const workLoad = await loadSpace(made.space.id);
    if (homeLoad.status !== "loaded" || workLoad.status !== "loaded") throw new Error("a space did not load");

    expect(favouritedNotes(homeLoad.notes).map((n) => n.id)).toEqual(["note0001"]);
    expect(favouritedNotes(workLoad.notes)).toEqual([]);
  });

  it("is still there when the note is carried to another space", async () => {
    // Moving a note between spaces is not built yet, but the mark has to survive it when it is: a
    // favourite kept in a list of ids would be lost by a move, because the copy in the other space is a
    // note with its own record. Kept on the record, it travels with it.
    const home = await started();
    const made = await createSpace("Work");
    if (made.status !== "created") throw new Error("the space was not made");

    const favourite = note({ id: "note0001", favouritedAt: 400 });
    await writeDoc(workspaceKey(home.id), { notes: [favourite], folders: [] });
    // the move, as the data sees it: the same record written into the other space
    await writeDoc(workspaceKey(made.space.id), { notes: [favourite], folders: [] });

    const workLoad = await loadSpace(made.space.id);
    if (workLoad.status !== "loaded") throw new Error("the space did not load");
    expect(favouritedNotes(workLoad.notes).map((n) => n.id)).toEqual(["note0001"]);
    expect(workLoad.notes[0].favouritedAt).toBe(400);
  });
});
