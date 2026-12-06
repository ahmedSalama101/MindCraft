/** The app's start and save, against the spaces data layer: the legacy notebook is moved into a space before
 *  the first read, every save lands in that space's own record, and the legacy key is left as the mirror an
 *  older build reads. The data layer's own rules are pinned in lib/spaces.test.ts; this is the wiring.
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
  (globalThis as unknown as { ResizeObserver: unknown }).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} };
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
const mountApp = async () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(createElement(App)); });
  await act(async () => {
    for (let i = 0; i < 100 && !container.querySelector("button span"); i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 80));
  });
};
const unmount = async () => { await act(async () => { root?.unmount(); }); container?.remove(); root = undefined; };

const onlySpaceId = async (): Promise<string> => {
  const index = await readSpaces();
  if (index.status !== "ok") throw new Error(`no spaces index (${index.status})`);
  if (index.index.spaces.length !== 1) throw new Error(`expected one space, found ${index.index.spaces.length}`);
  return index.index.spaces[0].id;
};

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  await clearDocs();
  setStoreUnreadable(false);
});
afterEach(unmount);

describe("the start and the save, through spaces", () => {
  it("moves the legacy notebook into a space before the first read, and leaves it as the mirror", async () => {
    const one = note({ title: "One" });
    await writeDoc(WORKSPACE_KEY, { notes: [one], folders: ["Work"] });
    await mountApp();

    const id = await onlySpaceId();
    const space = await readDoc<{ notes: Note[]; folders: string[] }>(workspaceKey(id));
    expect(space?.notes.map((n) => n.id), "the notebook is in the space's own record").toEqual([one.id]);
    expect(space?.folders).toEqual(["Work"]);
    // The note is on screen, read from the space rather than from the legacy key.
    expect(container.textContent).toContain("One");
    await settle(400);
    const legacy = await readDoc<{ notes: Note[]; mirror?: true }>(WORKSPACE_KEY);
    expect(legacy?.mirror, "the legacy record is the mirror an older build reads").toBe(true);
    expect(legacy?.notes.map((n) => n.id)).toEqual([one.id]);
  });

  it("writes a save to the space's record, not to the legacy key", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note({ title: "One" })], folders: [] });
    await mountApp();
    const id = await onlySpaceId();
    const before = await readDoc<{ notes: Note[] }>(workspaceKey(id));

    // A change the app makes on its own: a new note, which is one command and one autosave.
    await act(async () => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
    });
    await settle(40);
    const item = Array.from(container.querySelectorAll("button, [role='option'], li")).find((b) => ((b.textContent ?? "").trim()).startsWith("New note"));
    if (!item) throw new Error("no New note action in the palette");
    await act(async () => { item.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    await settle(400);

    const after = await readDoc<{ notes: Note[] }>(workspaceKey(id));
    expect(after?.notes.length, "the new note is in the space").toBe((before?.notes.length ?? 0) + 1);
    expect(after?.notes.some((n) => n.title === "Untitled")).toBe(true);
  });
});
