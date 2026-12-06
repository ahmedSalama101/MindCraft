/** The editor's mode across a load: what a fresh profile opens on, what a stored choice does, and what
 *  happens when the stored preference arrives after the editor has already mounted.
 *
 *  The mode is a stored preference, and the store is read asynchronously, so the two orders a load can take
 *  (record first, record after mount) are two different behaviours. Both are pinned here.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "@/components/App";
import Editor from "@/components/Editor";
import { WORKSPACE_KEY, clearDocs, deleteRecord, readRecord, setStoreUnreadable, updateRecord, writeDoc } from "@/lib/store";
import { SETTINGS_KEY, SETTINGS_SCHEMA_VERSION } from "@/lib/settings";
import type { AIConfig } from "@/lib/ai";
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

const note = (title: string, content: string): Note => ({ id: uid(), title, content, folder: "", created: 1, updated: 1 } as Note);
const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };
const settle = async (ms = 30) => { await act(async () => { await new Promise((r) => setTimeout(r, ms)); }); };

/** Which surface the editor is showing. Live puts the caret's block in a textarea of its own, labelled for
 *  what it holds; source is one textarea for the whole note, with no such label. */
const surface = (root: HTMLElement): "live" | "source" | "read" => {
  if (root.querySelector('textarea[aria-label="Current block"]')) return "live";
  if (root.querySelector("textarea")) return "source";
  return "read";
};

const putSettings = (value: unknown) => updateRecord(SETTINGS_KEY ? "settings" : "settings", SETTINGS_KEY, () => value);
const storedMode = async () => ((await readRecord<{ editor?: { mode?: string }; schemaVersion?: number }>("settings", SETTINGS_KEY)) ?? {}) as { editor?: { mode?: string }; schemaVersion?: number };

let container: HTMLElement;
let root: Root | undefined;

const mountApp = async () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(createElement(App)); });
  await act(async () => {
    for (let i = 0; i < 100 && !container.querySelector('button[aria-label="New note"]'); i++) await new Promise((r) => setTimeout(r, 10));
    for (let i = 0; i < 100 && container.textContent?.includes("Loading"); i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 30));
  });
};

const openNote = async (title: string) => {
  const row = Array.from(container.querySelectorAll("button")).find((b) => ((b.querySelector("span")?.textContent ?? b.textContent) ?? "").trim() === title);
  if (!row) throw new Error(`no note row reads "${title}"`);
  await click(row);
  await settle();
};

const unmount = async () => { await act(async () => { root?.unmount(); }); container?.remove(); root = undefined; };

/** The command palette's New note action: the keyboard route a person takes to a note that did not exist a
 *  moment ago, so the editor mounts fresh with whatever the stored mode is by then. */
const openPalette = async () => {
  await act(async () => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, ctrlKey: true, bubbles: true, cancelable: true }));
  });
  await settle(40);
};

const newNote = async () => {
  await openPalette();
  const item = Array.from(container.querySelectorAll("button, [role='option'], li"))
    .find((b) => ((b.textContent ?? "").trim()).startsWith("New note"));
  if (!item) throw new Error("no New note action in the palette");
  await click(item);
  await settle(120);
};

/** The text of the textarea that holds the note's body, whichever surface is showing. */
const openText = (root: HTMLElement) => root.querySelector<HTMLTextAreaElement>("textarea")?.value ?? "";

// The settings record lives in the device store, which outlives a test, so each one starts from a device
// that has never written a preference unless the test writes one.
beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  await deleteRecord("settings", SETTINGS_KEY);
  // The spaces index and the space records outlive a test like any other document; a leftover pair is two
  // notebooks that disagree, and a start that failed once refuses every write after it.
  await clearDocs();
  setStoreUnreadable(false);
});
afterEach(unmount);

describe("the mode a note opens on", () => {
  it("opens a fresh profile on live", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("One", "hello")], folders: [] });
    await mountApp();
    await openNote("One");
    expect(surface(container)).toBe("live");
  });

  it("opens on live when the stored mode is the old build's edit, and leaves live on disk", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("One", "hello")], folders: [] });
    await putSettings({ schemaVersion: 3, rev: 1, editor: { mode: "edit" } });
    await mountApp();
    await openNote("One");
    expect(surface(container), "the stored edit is read as live").toBe("live");
    expect(await storedMode()).toMatchObject({ schemaVersion: SETTINGS_SCHEMA_VERSION, editor: { mode: "live" } });
  });

  it("keeps a stored mode of read or live as it is", async () => {
    for (const mode of ["read", "live"] as const) {
      // Each pass is a device that has just been opened for the first time: the space records from the pass
      // before would otherwise be a second notebook, which the migration refuses.
      await clearDocs();
      setStoreUnreadable(false);
      await writeDoc(WORKSPACE_KEY, { notes: [note("One", "hello")], folders: [] });
      await putSettings({ schemaVersion: 3, rev: 1, editor: { mode } });
      await mountApp();
      await openNote("One");
      expect(surface(container), `a stored ${mode} is what the note opens on`).toBe(mode === "read" ? "read" : "live");
      expect((await storedMode()).editor?.mode).toBe(mode);
      await unmount();
    }
  });

  it("keeps a Source chosen after the upgrade across a reload", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("One", "hello")], folders: [] });
    await putSettings({ schemaVersion: 3, rev: 1, editor: { mode: "edit" } });
    await mountApp();
    await openNote("One");
    // The pick a person makes: the more menu's Source item.
    await click(container.querySelector('button[aria-label="More actions"]')!);
    await settle(20);
    const source = Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === "Source");
    if (!source) throw new Error("no Source item in the more menu");
    await click(source);
    await settle(80);
    expect((await storedMode()).editor?.mode, "the pick is written against the new version").toBe("edit");
    await unmount();

    await mountApp();
    await openNote("One");
    expect(surface(container), "the migration does not run twice and take the choice away").toBe("source");
  });
});

describe("a stored mode that arrives after the editor is mounted", () => {
  const cfg: AIConfig = { provider: "openai", apiKey: "", baseUrl: "", model: "", remember: false };
  const props = (n: Note) => ({
    note: n, notes: [n], folders: [], history: [], onRestoreVersion: () => {}, onChange: () => {},
    onApplyEdit: async () => ({ ok: true }), onRename: () => {}, onOpenTitle: () => {}, onOpen: () => {},
    onDelete: () => {}, onBack: () => {}, cfg, onSetup: () => {}, onAttach: async () => null,
  });

  it("takes the stored mode instead of the default", async () => {
    const n = note("One", "hello");
    container = document.createElement("div");
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(createElement(Editor, { ...props(n), mode: "live" })); });
    await settle(20);
    expect(surface(container)).toBe("live");
    await act(async () => { root!.render(createElement(Editor, { ...props(n), mode: "edit" })); });
    await settle(20);
    expect(surface(container), "the record arrived, so the editor follows it").toBe("source");
  });

  it("keeps the mode the person picked in this session when the record arrives late", async () => {
    const n = note("One", "hello");
    container = document.createElement("div");
    document.body.appendChild(container);
    await act(async () => { root = createRoot(container); root.render(createElement(Editor, { ...props(n), mode: "live" })); });
    await settle(20);
    await click(container.querySelector('button[aria-label="More actions"]')!);
    await settle(20);
    const source = Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === "Source");
    if (!source) throw new Error("no Source item in the more menu");
    await click(source);
    await settle(20);
    await act(async () => { root!.render(createElement(Editor, { ...props(n), mode: "live" })); });
    await settle(20);
    expect(surface(container), "their choice is the newer one").toBe("source");
  });
});

describe("the mode a new note opens on", () => {
  it("opens on live when the profile has never picked a mode", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("One", "hello")], folders: [] });
    await mountApp();
    await openNote("One");
    await newNote();
    expect(openText(container), "the note that just opened is the new one").toContain("Untitled");
    expect(surface(container)).toBe("live");
  });

  it("opens on live when the device still holds the old build's edit", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("One", "hello")], folders: [] });
    await putSettings({ schemaVersion: 3, rev: 1, editor: { mode: "edit" } });
    await mountApp();
    await openNote("One");
    await newNote();
    expect(openText(container), "the note that just opened is the new one").toContain("Untitled");
    expect(surface(container), "the stored edit is the old build's default, not a Source pick").toBe("live");
    expect((await storedMode()).editor?.mode, "and it is live on disk from now on").toBe("live");
  });

  it("opens on Source when the person picked Source", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("One", "hello")], folders: [] });
    await mountApp();
    await openNote("One");
    await click(container.querySelector('button[aria-label="More actions"]')!);
    await settle(20);
    const source = Array.from(container.querySelectorAll("button")).find((b) => (b.textContent ?? "").trim() === "Source");
    if (!source) throw new Error("no Source item in the more menu");
    await click(source);
    await settle(80);
    expect(await storedMode(), "the pick is stored before the next note is made").toMatchObject({ editor: { mode: "edit" } });
    await newNote();
    expect(openText(container), "the note that just opened is the new one").toContain("Untitled");
    expect(surface(container), "their choice is what the new note opens on").toBe("source");
  });
});
