/** The star and the list it feeds, as the app draws them: the control on the reading bar, the section above
 *  the tree, and the record both of them end up changing. The command layer's own rules (the stamp, the
 *  undo, the byte-for-byte round trip) are pinned in lib/commands/note-commands.test.ts; what is pinned here
 *  is that the app is wired to them and that the list follows the record.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "@/components/App";
import { WORKSPACE_KEY, clearDocs, readDoc, setStoreUnreadable, writeDoc } from "@/lib/store";
import { readSpaces, workspaceKey } from "@/lib/spaces";
import { uid, type Note } from "@/lib/notes";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
if (typeof (globalThis as unknown as { ResizeObserver?: unknown }).ResizeObserver !== "function") {
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
}
if (typeof window.matchMedia !== "function") {
  (window as unknown as { matchMedia: unknown }).matchMedia = (query: string) => ({
    matches: false, media: query, onchange: null,
    addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => false,
  });
}

const note = (over: Partial<Note> = {}): Note =>
  ({ id: uid(), title: "One", content: "hello", folder: "", created: 1, updated: 1, ...over }) as Note;

let container: HTMLElement;
let root: Root | undefined;

const settle = async (ms = 40) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };

const mountApp = async () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(createElement(App)); });
  await act(async () => {
    for (let i = 0; i < 100 && !container.querySelector("button span"); i++) await new Promise((r) => setTimeout(r, 10));
    for (let i = 0; i < 100 && (container.textContent ?? "").includes("Loading"); i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 80));
  });
};

const unmount = async () => { await act(async () => { root?.unmount(); }); container?.remove(); root = undefined; };

const byLabel = (label: string) => container.querySelector<HTMLElement>(`button[aria-label="${label}"]`);
const buttonSaying = (text: string) =>
  Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === text);

/** Every button whose visible label is exactly this title: the same row in whichever list is on screen. */
const rowsSaying = (title: string) =>
  Array.from(container.querySelectorAll("button")).filter(
    (b) => (((b.querySelector("span")?.textContent ?? b.textContent) ?? "").trim() === title),
  );

const openNote = async (title: string) => {
  const row = Array.from(container.querySelectorAll("button")).find((b) => ((b.querySelector("span")?.textContent ?? b.textContent) ?? "").trim() === title);
  if (!row) throw new Error(`no note row reads "${title}"`);
  await click(row);
  await settle(80);
};

/** The open space's record, as the app writes it. A save is on a 250ms debounce, so a caller waits first. */
const spaceRecord = async (): Promise<{ notes: Note[]; folders: string[] }> => {
  const index = await readSpaces();
  if (index.status !== "ok") throw new Error(`the device has no spaces index (${index.status})`);
  const id = index.index.spaces[0].id;
  return (await readDoc<{ notes: Note[]; folders: string[] }>(workspaceKey(id))) ?? { notes: [], folders: [] };
};

// Each test starts on a device that has never been opened: the spaces index and every space record are
// documents like the notebook, so they outlive a test and would otherwise leave two notebooks that disagree
// (which the migration refuses, correctly) or a start that failed once and refuses every write after it.
beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  await clearDocs();
  setStoreUnreadable(false);
});
afterEach(unmount);

describe("the star on the reading bar", () => {
  it("marks the open note, and unmarks it", async () => {
    const one = note({ title: "One", content: "hello" });
    await writeDoc(WORKSPACE_KEY, { notes: [one], folders: [] });
    await mountApp();
    await openNote("One");
    // Read mode: the star is on the reading row, and the row's primary button is what switches there.
    await click(buttonSaying("Read")!);
    await settle(40);
    const star = byLabel("Favourite");
    expect(star, "the reading row carries the star").not.toBeNull();
    expect(star!.getAttribute("aria-pressed")).toBe("false");

    await click(star!);
    await settle(400); // the autosave's debounce, so the record is the one the app wrote
    let stored = await spaceRecord();
    expect(stored.notes.find((n) => n.id === one.id)?.favouritedAt, "the mark is in the note's own record").toBeGreaterThan(0);
    expect(stored.notes.find((n) => n.id === one.id)?.updated, "a star is not an edit").toBe(one.updated);
    expect(byLabel("Remove from favourites")?.getAttribute("aria-pressed")).toBe("true");

    await click(byLabel("Remove from favourites")!);
    await settle(400);
    stored = await spaceRecord();
    expect("favouritedAt" in (stored.notes.find((n) => n.id === one.id) ?? {}), "unmarking removes the field").toBe(false);
    expect(byLabel("Favourite")?.getAttribute("aria-pressed")).toBe("false");
  });
});

/** The tab is a place, not a section: it holds what the star writes, and it is reached the way Notes and
 *  Bookmarks are, from the row of tabs. */
describe("the favourites tab", () => {
  it("sits beside Notes and Bookmarks and says what it is when it is empty", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note({ title: "One" })], folders: [] });
    await mountApp();
    const labels = Array.from(container.querySelectorAll("button"))
      .map((b) => (b.textContent ?? "").trim())
      .filter((t) => t === "Notes" || t === "Bookmarks" || t === "Favourites");
    expect(labels).toEqual(["Notes", "Bookmarks", "Favourites"]);
    await click(buttonSaying("Favourites")!);
    await settle(30);
    expect(container.textContent).toContain("No favourites yet");
    // The star is the only way in, so the empty state points at it rather than offering a second path.
    expect(buttonSaying("Save a link")).toBeUndefined();
  });

  it("lists a starred note and a starred bookmark, newest mark first, and leaves a trashed one out", async () => {
    const starred = note({ title: "Starred note", favouritedAt: 200 });
    const bookmark = note({ title: "Starred link", folder: "Bookmarks", content: "https://example.com/page", favouritedAt: 300 });
    const trashed = note({ title: "Starred and trashed", favouritedAt: 400, deletedAt: 500 });
    await writeDoc(WORKSPACE_KEY, { notes: [starred, bookmark, trashed], folders: ["Bookmarks"] });
    await mountApp();
    await click(buttonSaying("Favourites")!);
    await settle(30);
    const text = container.textContent ?? "";
    expect(text).toContain("Starred note");
    // The bookmark keeps the row the Bookmarks pane draws, so it reads as a link and not as a note.
    expect(text).toContain("example.com");
    // Two live favourites, not three: the trashed one keeps its mark on the record and is not listed.
    expect(text).not.toContain("Starred and trashed");
    expect(text.indexOf("Starred link"), "the newest mark is first").toBeLessThan(text.indexOf("Starred note"));
  });

  it("is a shortcut, not a move: the note is still in the tree", async () => {
    const starred = note({ title: "Starred note", favouritedAt: 200 });
    await writeDoc(WORKSPACE_KEY, { notes: [starred], folders: [] });
    await mountApp();
    await click(buttonSaying("Favourites")!);
    await settle(30);
    expect(rowsSaying("Starred note").length, "once in the favourites pane").toBe(1);
    await click(buttonSaying("Notes")!);
    await settle(30);
    expect(rowsSaying("Starred note").length, "and once in the notes tree").toBe(1);
    // Nothing is left above the tree now that favourites has its own place.
    expect(container.textContent).not.toContain("No favourites yet");
  });

  it("takes the tag filter the way the other two lists do", async () => {
    const tagged = note({ title: "Tagged favourite", content: "hello #demo", favouritedAt: 200 });
    const plain = note({ title: "Plain favourite", content: "hello", favouritedAt: 300 });
    await writeDoc(WORKSPACE_KEY, { notes: [tagged, plain], folders: [] });
    await mountApp();
    const chip = Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim().startsWith("#demo"));
    expect(chip, "the tag chip sits in the notes pane").toBeTruthy();
    await click(chip!);
    await settle(30);
    await click(buttonSaying("Favourites")!);
    await settle(30);
    const text = container.textContent ?? "";
    expect(text).toContain("1 favourite tagged #demo");
    expect(text).toContain("Tagged favourite");
    expect(text).not.toContain("Plain favourite");
  });
});
