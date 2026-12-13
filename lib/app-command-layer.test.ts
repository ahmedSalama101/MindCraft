/** The app, mounted in jsdom, driven the way a person drives it.
 *
 *  The unit tests under lib/commands cover the layer in isolation. This file exists because the failures
 *  it guards against only happen once the layer is wired into the app: a command that refuses an argument
 *  the app always passes (so a button creates nothing), and two listeners on the same keystroke (so one
 *  Cmd+Z undoes two steps). Both are behaviour of the whole screen, not of a module.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "@/components/App";
import { WORKSPACE_KEY, clearDocs, setStoreUnreadable, writeDoc } from "@/lib/store";
import { uid, type Note } from "@/lib/notes";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// jsdom has neither, and the graph and the AI panel ask for them while the app is mounted.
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

const buttons = (root: HTMLElement) => Array.from(root.querySelectorAll("button"));
const buttonWith = (root: HTMLElement, text: string) => {
  // A row's text is its title and its preview line, so a row is matched by the title span it starts with.
  const found = buttons(root).find((b) => ((b.querySelector("span")?.textContent ?? b.textContent) ?? "").trim() === text);
  if (!found) throw new Error(`no button reads "${text}"; the page reads: ${buttons(root).map((b) => (b.textContent ?? "").trim()).join(" | ")}`);
  return found;
};
/** A palette row. Its text is the label, the hint and the shortcut run together, so it is matched by the
 *  label it starts with, with an optional further filter for the two rows that share a prefix.
 *
 *  A row is a `role="option"` in the palette's listbox, not a button: the list is one combobox/listbox
 *  control the arrow keys move through, and a row that was also a button would be a second thing Tab could
 *  reach inside it. */
const paletteRow = (root: HTMLElement, label: string, extra: (text: string) => boolean = () => true) => {
  const rows = Array.from(root.querySelectorAll<HTMLElement>('[role="option"]'));
  const found = rows.find((row) => {
    const text = (row.textContent ?? "").trim();
    return text.startsWith(label) && extra(text);
  });
  if (!found) throw new Error(`no palette row starts with "${label}"; the rows read: ${rows.map((r) => (r.textContent ?? "").trim()).join(" | ")}`);
  return found;
};
const buttonLabelled = (root: HTMLElement, label: string) => {
  const found = root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
  if (!found) throw new Error(`no button labelled "${label}"`);
  return found;
};
/** The sidebar's note rows: one per note, each carrying its title and nothing else. */
const noteRows = (root: HTMLElement) =>
  Array.from(root.querySelectorAll<HTMLButtonElement>('button[dir="auto"]')).map((b) =>
    // A row is a title and, since the preview line, a second span under it. The row is identified by the
    // title, which is what a person reads first.
    (b.querySelector("span")?.textContent ?? b.textContent ?? "").trim(),
  );
/** Switches the note's surface the way a person does: the bar's one mode control, which is named for the
 *  surface it switches to. */
const clickMode = async (root: HTMLElement, name: "Read" | "Edit") => {
  const button = Array.from(root.querySelectorAll<HTMLButtonElement>("button")).find((b) => (b.textContent ?? "").trim() === name);
  if (!button) throw new Error(`no ${name} control in the note's bar`);
  await act(async () => { button.click(); });
};
/** The note's own bar arrives with the editor, which is mounted two frames after the note's text paints
 *  (EditorWhenReady, and that deferral is what took opening a note from a second to a quarter of it). So the
 *  test waits for the control it is about to use instead of assuming the bar is there on the same tick. */
const waitForMode = async (root: HTMLElement) => {
  await act(async () => {
    const modeButton = () => buttons(root).some((b) => ["Read", "Edit"].includes((b.textContent ?? "").trim()));
    for (let i = 0; i < 100 && !modeButton(); i++) await new Promise((r) => setTimeout(r, 10));
  });
};
/** Types into a controlled input the way React hears it: the native setter, then an input event. */
const typeInto = async (el: HTMLInputElement, text: string) => {
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};
const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };
/** Creating a note the way these tests can drive it. The + is a Radix menu, which opens on pointerdown and
 *  jsdom does not deliver one from a click, so creation goes through the palette - a real path a person
 *  uses, and the one that stays reachable when the menu's plumbing changes. */
const createFromPalette = async (root: HTMLElement) => {
  await pressKey(document.body, "k");
  const search = root.querySelector<HTMLInputElement>('input[placeholder="Search notes or run a command"]');
  if (!search) throw new Error("the palette did not open");
  await typeInto(search, "New note");
  await click(paletteRow(root, "New note", (t) => !t.startsWith("New note from template")));
};
const pressKey = async (target: EventTarget, key: string) => {
  await act(async () => { target.dispatchEvent(new KeyboardEvent("keydown", { key, metaKey: true, bubbles: true, cancelable: true })); });
};

/** A stored note with a real id: the loader refuses an id that is not the app's own shape, which is why
 *  these are minted by `uid()` rather than written as "a" or "t". */
const note = (title: string, over: Partial<Note> = {}): Note => ({
  id: uid(),
  title,
  content: `# ${title}\n\n`,
  folder: "",
  created: 1,
  updated: 1,
  ...over,
} as Note);

let container: HTMLElement;
let root: Root;

const mount = async () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(App));
  });
  // The app reads its workspace in an effect, through IndexedDB, so the screen is not the workspace until
  // that settles. Wait for the read rather than for a fixed number of turns.
  await act(async () => {
    for (let i = 0; i < 100 && !container.querySelector('button[aria-label="New note"]'); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    for (let i = 0; i < 100 && container.textContent?.includes("Loading"); i++) {
      await new Promise((r) => setTimeout(r, 10));
    }
    await new Promise((r) => setTimeout(r, 20));
  });
};

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  // The device outlives a test, and since spaces landed a start reads an index and a space record from it: a
  // leftover pair is two notebooks that disagree, which the migration refuses (correctly), and a start that
  // failed once refuses every write after it.
  await clearDocs();
  setStoreUnreadable(false);
});

afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container?.remove();
});

describe("creating a note at the root", () => {
  it("makes a real note from the palette, which is where the + menu's actions also live", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [], folders: [] });
    await mount();
    await createFromPalette(container);
    expect(noteRows(container)).toContain("Untitled");
  });

  it("makes a real note from the palette", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [], folders: [] });
    await mount();
    await pressKey(document.body, "k");
    await click(paletteRow(container, "New note", (t) => !t.includes("template")));
    expect(noteRows(container)).toContain("Untitled");
  });

  it("makes a real note from a [[link]] to a note that is not here", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("Alpha", { content: "# Alpha\n\nsee [[Ghost note]]\n" })], folders: [] });
    await mount();
    await click(buttonWith(container, "Alpha"));
    // The note's bar is part of the first render, not something that arrives with the writing surface:
    // opening a note used to leave the text on screen with no controls until CodeMirror had mounted.
    expect(buttons(container).some((b) => (b.textContent ?? "").trim() === "Read"), "the bar is there with the text").toBe(true);
    // Reading is one of three surfaces now, picked from the note's own bar, so the test picks it the way a
    // person does - once the bar is on screen.
    await waitForMode(container);
    await clickMode(container, "Read");
    const link = container.querySelector<HTMLElement>("[data-wiki]");
    expect(link, "the note should render its wiki link in Read").not.toBeNull();
    await click(link as HTMLElement);
    expect(noteRows(container)).toContain("Ghost note");
    // The mode is stored now, so it outlives this test: leaving the app in Preview would open the next test's
    // note rendered, with no textarea to type into. The note the link opened has its own bar, one deferral
    // later, and it may already be in Edit - the control only says "Edit" when the note is being read.
    await waitForMode(container);
    if (buttons(container).some((b) => (b.textContent ?? "").trim() === "Edit")) await clickMode(container, "Edit");
  });

  it("makes a real note from a template", async () => {
    await writeDoc(WORKSPACE_KEY, {
      notes: [note("Daily", { folder: "Templates", content: "# Daily\n\n## Sections\n" })],
      folders: ["Templates"],
    });
    await mount();
    await pressKey(document.body, "k");
    const search = container.querySelector<HTMLInputElement>('input[placeholder="Search notes or run a command"]');
    expect(search, "the palette should open with its search field").not.toBeNull();
    // The palette shows six commands before a query narrows them, so the template is reached by typing its
    // name, which is also how a person reaches it.
    await typeInto(search as HTMLInputElement, "Daily");
    await click(paletteRow(container, "New note from template: Daily"));
    const rows = noteRows(container);
    expect(rows.some((t) => t.startsWith("Daily "))).toBe(true);
  });

  it("makes a real note inside a folder, which is the path that already worked", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [], folders: ["Work"] });
    await mount();
    await click(buttonLabelled(container, "New note in Work"));
    expect(noteRows(container)).toContain("Untitled");
  });
});

describe("one Cmd+Z is one step", () => {
  it("undoes exactly one of two creates when the key lands on the page", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [], folders: [] });
    await mount();
    await createFromPalette(container);
    await createFromPalette(container);
    expect(noteRows(container).length).toBe(2);
    await pressKey(document.body, "z");
    expect(noteRows(container).length).toBe(1);
  });

  it("leaves the app alone when the key lands in a text field, so the browser's own undo runs", async () => {
    // The field this used to use was the editor's own textarea, which the blocks editor had and CodeMirror
    // does not. The rule it protects is about every text field in the app, not that one: a Cmd+Z typed into a
    // field belongs to the field, and the app's undo must not step on it. The search box is the field that is
    // always there, so it is the one this drives.
    await writeDoc(WORKSPACE_KEY, { notes: [], folders: [] });
    await mount();
    await createFromPalette(container);
    await createFromPalette(container);
    const field = container.querySelector('input[aria-label="Search notes"]');
    expect(field, "the search field should be on the page").not.toBeNull();
    await pressKey(field as HTMLInputElement, "z");
    expect(noteRows(container).length).toBe(2);
  });
});
