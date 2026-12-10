/** The space switcher, as the app draws it: the bar above the search field, the menu it opens, and what a
 *  switch, a create, a rename, a delete and a restore do to the device. The data layer's own rules are pinned
 *  in lib/spaces.test.ts; what is pinned here is the surface - that the sequence in the contract's section 4
 *  runs, that the open note closes with the undo history, that the two notebooks are replaced together, and
 *  that the last space cannot be deleted from the menu.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import App from "@/components/App";
import { DOCS, clearDocs, putRecords, readDoc, setStoreUnreadable } from "@/lib/store";
import { readSpaces, workspaceKey, writeSpaces } from "@/lib/spaces";
import { createFolder } from "@/lib/commands/note-commands";
import type { Session } from "@/lib/commands/session";
import { uid, type Note } from "@/lib/notes";
import type { Workspace } from "@/lib/store";
import { resetSettings } from "@/lib/settings";

/** The session the app made, so a test can read the undo history the switch has to drop. */
const sessions: Session<Workspace>[] = [];
vi.mock("@/lib/commands/session", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/commands/session")>();
  return {
    ...real,
    createSession: (options: Parameters<typeof real.createSession>[0]) => {
      const session = real.createSession(options);
      sessions.push(session as unknown as Session<Workspace>);
      return session;
    },
  };
});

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

const HOME = "spacehome0001";
const WORK = "spacework0002";
const one = note({ id: "noteone0001", title: "One" });
const two = note({ id: "notetwo0002", title: "Two" });

let container: HTMLElement;
let root: Root | undefined;

const settle = async (ms = 60) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };
/** Polls the screen until it says what the action promised. A fixed sleep is what made this suite fail in a
 *  full run and pass alone: the delete is a delete, a switch and two writes, and their time is not ours. */
const waitFor = async (predicate: () => boolean, what: string, timeout = 5000) => {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    if (predicate()) return;
    await settle(20);
  }
  throw new Error(`timed out waiting for ${what}; the screen says: ${text().slice(0, 300)}`);
};
const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };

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

/** Two spaces on the device, each with its own notebook, and no legacy record: the app opens the first. */
const seedTwoSpaces = async () => {
  await writeSpaces({ spaces: [{ id: HOME, name: "Home", created: 1 }, { id: WORK, name: "Work", created: 2 }], schemaVersion: 1 });
  await putRecords([
    { store: DOCS, key: workspaceKey(HOME), value: { notes: [one], folders: ["Projects"] } },
    { store: DOCS, key: workspaceKey(WORK), value: { notes: [two], folders: ["Clients"] } },
  ]);
};

const seedOneSpace = async () => {
  await writeSpaces({ spaces: [{ id: HOME, name: "Home", created: 1 }], schemaVersion: 1 });
  await putRecords([{ store: DOCS, key: workspaceKey(HOME), value: { notes: [one], folders: [] } }]);
};

const bar = () => container.querySelector<HTMLElement>('button[aria-label^="Space: "]');
const menu = () => container.querySelector<HTMLElement>('[role="menu"][aria-label="Spaces"]');
const labelOf = (el: Element) => (el.textContent ?? "").replace("✓", "").trim();
const rows = () => Array.from(menu()?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? []);
const rowSaying = (text: string) => rows().find((row) => labelOf(row) === text);
const openMenu = async () => { await click(bar()!); await settle(40); };
const text = () => container.textContent ?? "";
const titles = () => Array.from(container.querySelectorAll("aside button span:first-child")).map((el) => (el.textContent ?? "").trim());

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  sessions.length = 0;
  await clearDocs();
  // The pointer to the open space lives in the settings record, which clearDocs does not touch: a switch in
  // one test would open its space in the next one, and the delete test would delete the wrong space.
  await resetSettings();
  setStoreUnreadable(false);
});
afterEach(unmount);

describe("the space bar and its menu", () => {
  it("switches: the open note closes, the undo history is dropped, and both notebooks change together", async () => {
    await seedTwoSpaces();
    await mountApp();
    expect(labelOf(bar()!), "the bar names the space that is open").toContain("Home");

    // A note open, and one undoable change in the history the switch has to drop.
    const row = Array.from(container.querySelectorAll("aside button")).find((b) => (b.textContent ?? "").includes("One"));
    await click(row!);
    await settle(80);
    const session = sessions[sessions.length - 1];
    await act(async () => { session.run(createFolder({ name: "Temp" })); });
    await settle(40);
    expect(session.undoLabel(), "there is history to drop").toBeTruthy();

    await openMenu();
    expect(labelOf(menu()!), "the menu lists both spaces").toContain("Work");
    await click(rowSaying("Work")!);
    await waitFor(() => text().includes("Switched to Work."), "the switch to be reported");

    expect(labelOf(bar()!), "the bar follows the space").toContain("Work");
    expect(session.undoLabel(), "the undo history belongs to the notebook that was left").toBeNull();
    // The note is closed: the editor's body is gone, and so is the reading bar.
    expect(container.querySelector('[placeholder^="Start writing"]'), "the open note closes").toBeNull();
    // Both halves changed together: Work's note and folder are here, Home's are not.
    expect(titles()).toContain("Two");
    expect(titles()).not.toContain("One");
    expect(text()).toContain("Clients");
    expect(text()).not.toContain("Projects");
    // And the switch says so, with no Undo offered for the space that was left.
    expect(text()).toContain("Switched to Work.");
    expect(Array.from(container.querySelectorAll("button")).some((b) => (b.textContent ?? "").trim() === "Undo")).toBe(false);

    // Nothing crossed: each record still holds its own notebook.
    expect(((await readDoc<{ notes: Note[] }>(workspaceKey(HOME)))?.notes ?? []).map((n) => n.title)).toEqual(["One"]);
    expect(((await readDoc<{ notes: Note[] }>(workspaceKey(WORK)))?.notes ?? []).map((n) => n.title)).toEqual(["Two"]);
  });

  it("creates a space and leaves the person where they were", async () => {
    await seedOneSpace();
    await mountApp();
    window.prompt = () => "Ideas";
    await openMenu();
    await click(rowSaying("New space…")!);
    await waitFor(() => text().includes("Created “Ideas”"), "the new space to be reported");

    expect(text()).toContain("Created “Ideas”");
    expect(labelOf(bar()!), "creating does not switch").toContain("Home");
    const index = await readSpaces();
    expect(index.status === "ok" && index.index.spaces.map((space) => space.name)).toEqual(["Home", "Ideas"]);
    await openMenu();
    expect(rowSaying("Ideas"), "the new space is in the menu").toBeTruthy();
  });

  it("renames the space it is in, in the bar and on the device", async () => {
    await seedOneSpace();
    await mountApp();
    window.prompt = () => "Home base";
    await openMenu();
    await click(rowSaying("Rename this space…")!);
    await waitFor(() => text().includes("Renamed to “Home base”"), "the rename to be reported");

    expect(labelOf(bar()!)).toContain("Home base");
    const index = await readSpaces();
    expect(index.status === "ok" && index.index.spaces[0].name).toBe("Home base");
  });

  it("deletes the open space softly: the list moves on, and the space is offered back under Deleted", async () => {
    await seedTwoSpaces();
    await mountApp();
    await openMenu();
    await click(rowSaying("Delete this space…")!);
    // The question is the app's own dialog, so the answer is a press on it rather than a window.confirm.
    await waitFor(() => container.querySelector('[role="dialog"]') !== null, "the delete question to be asked");
    const dialog = container.querySelector('[role="dialog"]')!;
    expect(dialog.getAttribute("aria-label"), "the question names the space it deletes").toBe("Delete the space “Home”?");
    const confirm = Array.from(dialog.querySelectorAll("button")).find((button) => (button.textContent ?? "").trim() === "Delete space");
    expect(confirm, "the confirming button says what it does").toBeTruthy();
    await click(confirm!);
    await waitFor(() => text().includes("Deleted “Home”"), "the delete to be reported");

    // The open space is gone from the live list and from the screen; the other one is open.
    expect(labelOf(bar()!)).toContain("Work");
    expect(titles()).toContain("Two");
    expect(titles()).not.toContain("One");
    const index = await readSpaces();
    const home = index.status === "ok" ? index.index.spaces.find((space) => space.id === HOME) : undefined;
    expect(home?.deletedAt, "the stamp is the only change").toBeGreaterThan(0);
    expect(((await readDoc<{ notes: Note[] }>(workspaceKey(HOME)))?.notes ?? []).map((n) => n.title), "the record is not touched").toEqual(["One"]);

    // And the deleted space is offered back, which is what "nothing was deleted" looks like on screen.
    await openMenu();
    expect(rowSaying("Home"), "a deleted space is not in the live list").toBeUndefined();
    expect(rowSaying("Restore “Home”"), "it is under Deleted, by name").toBeTruthy();
    await click(rowSaying("Restore “Home”")!);
    await waitFor(() => text().includes("Restored “Home”"), "the restore to be reported");
    const after = await readSpaces();
    expect(after.status === "ok" && after.index.spaces.find((space) => space.id === HOME)?.deletedAt).toBeUndefined();
  });

  it("refuses to delete the only space, and says why before it is pressed", async () => {
    await seedOneSpace();
    await mountApp();
    await openMenu();
    const remove = rowSaying("Delete this space…");
    expect(remove, "the row is there, so the rule is visible").toBeTruthy();
    expect(remove!.hasAttribute("disabled"), "and it cannot be pressed").toBe(true);
    expect(text()).toContain("A device needs at least one space.");
    // The device is unchanged: one space, still live.
    const index = await readSpaces();
    expect(index.status === "ok" && index.index.spaces.filter((space) => space.deletedAt === undefined)).toHaveLength(1);
  });
});
