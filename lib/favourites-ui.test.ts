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

describe("the favourites section", () => {
  it("is not there when nothing is favourited", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note({ title: "One" })], folders: [] });
    await mountApp();
    expect(buttonSaying("Favourites")).toBeUndefined();
  });

  it("splits the notes from the bookmarks, and leaves a trashed one out", async () => {
    const favourited = note({ title: "Starred note", favouritedAt: 200 });
    const bookmark = note({ title: "Starred link", folder: "Bookmarks", content: "https://example.com/page", favouritedAt: 300 });
    const trashed = note({ title: "Starred and trashed", favouritedAt: 400, deletedAt: 500 });
    await writeDoc(WORKSPACE_KEY, { notes: [favourited, bookmark, trashed], folders: ["Bookmarks"] });
    await mountApp();

    const header = buttonSaying("Favourites");
    expect(header, "the section is drawn once something is in it").toBeTruthy();
    // Two live favourites, not three: the trashed one keeps its mark on the record and is left out of the list.
    expect(header!.parentElement?.textContent).toContain("2");
    expect(container.textContent).toContain("Notes");
    expect(container.textContent).toContain("Bookmarks");
    // The bookmark is listed with the site it points at, the same row the Bookmarks pane draws.
    expect(container.textContent).toContain("example.com");
    expect(container.textContent).not.toContain("Starred and trashed");
    // A favourite is a shortcut, not a move: it is still in its folder as well.
    const rows = Array.from(container.querySelectorAll("button")).filter((b) => ((b.querySelector("span")?.textContent ?? "") ?? "").trim() === "Starred note");
    expect(rows.length, "the note is in the section and in the tree").toBeGreaterThan(1);
  });

  it("folds, and stays folded", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note({ title: "Starred note", favouritedAt: 200 })], folders: [] });
    await mountApp();
    const header = buttonSaying("Favourites")!;
    expect(header.getAttribute("aria-expanded")).toBe("true");
    await click(header);
    await settle(30);
    expect(buttonSaying("Favourites")!.getAttribute("aria-expanded")).toBe("false");
  });
});
