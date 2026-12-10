import { describe, expect, it, vi } from "vitest";
import { readListSort, readListSortOnServer, sortNotes, subscribeListSort, writeListSort } from "./list-sort";
import type { Note } from "./notes";

const note = (title: string, created: number, updated: number): Note => ({ id: title, title, folder: "", content: "", created, updated });

const notes = [note("Beta", 3, 10), note("alpha", 1, 30), note("Gamma", 2, 20)];

describe("sortNotes", () => {
  it("orders by title, and does not touch the list it was given", () => {
    const before = notes.map((n) => n.title);
    expect(sortNotes(notes, "title").map((n) => n.title)).toEqual(["alpha", "Beta", "Gamma"]);
    expect(notes.map((n) => n.title)).toEqual(before);
  });

  it("orders by last edited, newest first", () => {
    expect(sortNotes(notes, "updated").map((n) => n.title)).toEqual(["alpha", "Gamma", "Beta"]);
  });

  it("orders by when it was written, newest first", () => {
    expect(sortNotes(notes, "created").map((n) => n.title)).toEqual(["Beta", "Gamma", "alpha"]);
  });

  it("orders by the note's first tag, with the untagged notes together at the end", () => {
    const tagged = [note("zeta", 1, 1), note("alpha", 1, 1), note("mid", 1, 1), note("none-b", 1, 1), note("none-a", 1, 1)];
    const tags: Record<string, string[]> = { zeta: ["work"], alpha: ["ideas"], mid: ["work", "ideas"], "none-b": [], "none-a": [] };
    expect(sortNotes(tagged, "tag", (n) => tags[n.title] ?? []).map((n) => n.title)).toEqual(["alpha", "mid", "zeta", "none-a", "none-b"]);
  });

  it("breaks a tie by title, so two notes cannot swap between renders", () => {
    const tied = [note("two", 1, 5), note("one", 1, 5)];
    expect(sortNotes(tied, "updated").map((n) => n.title)).toEqual(["one", "two"]);
  });
});

describe("the order remembered on the device", () => {
  it("reads title when nothing is stored, and the stored order otherwise", () => {
    localStorage.clear();
    expect(readListSort()).toBe("title");
    writeListSort("updated");
    expect(readListSort()).toBe("updated");
  });

  it("reads title on the server, whatever this browser last chose", () => {
    localStorage.clear();
    writeListSort("created");
    expect(readListSortOnServer()).toBe("title");
  });

  it("tells its subscribers when the order is written, and lets them leave", () => {
    localStorage.clear();
    const heard = vi.fn();
    const stop = subscribeListSort(heard);
    writeListSort("tag");
    expect(heard).toHaveBeenCalledTimes(1);
    stop();
    writeListSort("title");
    expect(heard).toHaveBeenCalledTimes(1);
  });
});
