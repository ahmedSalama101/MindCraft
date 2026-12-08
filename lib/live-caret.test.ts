/** The caret in the live editor, driven the way a keyboard drives it.
 *
 *  The live surface keeps one textarea, holding the block the caret is in, and a write can ask for a
 *  selection that React applies after it has put the new value in the DOM. That request is a ref, so a
 *  request made when nothing re-renders stays armed, and the next keystroke's render applies an offset that
 *  is one character behind the text that was just typed. These tests type through the real app to catch
 *  that, because the divergence only exists between a keydown and the commit that follows it.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import App from "@/components/App";
import { WORKSPACE_KEY, clearDocs, readDoc, setStoreUnreadable, writeDoc } from "@/lib/store";
import { readSpaces, workspaceKey } from "@/lib/spaces";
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

const note = (title: string, content: string): Note => ({ id: uid(), title, content, folder: "", created: 1, updated: 1 } as Note);

const click = async (el: Element) => { await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); }); };

/** One keystroke, the way React hears it: the native setter, then the input event, with the caret where a
 *  person's caret would be after the character landed. */
const type = async (el: HTMLTextAreaElement, ch: string) => {
  await act(async () => {
    const at = el.selectionStart ?? el.value.length;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(el, el.value.slice(0, at) + ch + el.value.slice(at));
    el.setSelectionRange(at + 1, at + 1);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const key = async (el: HTMLTextAreaElement, k: string, mods: { ctrlKey?: boolean } = {}) => {
  await act(async () => { el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...mods })); });
};

let container: HTMLElement;
let root: Root | undefined;

const mount = async () => {
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => { root = createRoot(container); root.render(createElement(App)); });
  await act(async () => {
    for (let i = 0; i < 100 && !container.querySelector('button[aria-label="New note"]'); i++) await new Promise((r) => setTimeout(r, 10));
    for (let i = 0; i < 100 && container.textContent?.includes("Loading"); i++) await new Promise((r) => setTimeout(r, 10));
    await new Promise((r) => setTimeout(r, 20));
  });
};

/** Opens a note from the list and returns the block the live editor put in source. */
const open = async (title: string): Promise<HTMLTextAreaElement> => {
  const row = Array.from(container.querySelectorAll("button")).find((b) => ((b.querySelector("span")?.textContent ?? b.textContent) ?? "").trim() === title);
  if (!row) throw new Error(`no note row reads "${title}"`);
  await click(row);
  await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
  const ta = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Current block"]');
  if (!ta) throw new Error("the live editor put no block in source");
  return ta;
};

/** The note as the device holds it, once the app's write queue has caught up. */
const stored = async (): Promise<string> => {
  for (let i = 0; i < 50; i++) {
    // The app saves into the open space's own record; the legacy key is only the mirror an older build reads,
    // and it is written ten seconds behind the save.
    const index = await readSpaces();
    if (index.status !== "ok") { await new Promise((r) => setTimeout(r, 10)); continue; }
    const doc = await readDoc<{ notes: { content: string }[] }>(workspaceKey(index.index.spaces[0].id));
    const content = doc?.notes?.[0]?.content;
    if (typeof content === "string") return content;
    await new Promise((r) => setTimeout(r, 10));
  }
  return "";
};

/** Waits for the device to hold a note that satisfies the predicate, and returns what it holds either way. */
const until = async (pred: (content: string) => boolean): Promise<string> => {
  let last = "";
  for (let i = 0; i < 100; i++) {
    last = await stored();
    if (pred(last)) return last;
    await new Promise((r) => setTimeout(r, 10));
  }
  return last;
};

beforeEach(async () => {
  localStorage.clear();
  sessionStorage.clear();
  document.body.innerHTML = "";
  // The spaces index and the space records outlive a test like any other document; a leftover pair is two
  // notebooks that disagree, and a start that failed once refuses every write after it.
  await clearDocs();
  setStoreUnreadable(false);
});
afterEach(async () => { await act(async () => { root?.unmount(); }); container?.remove(); root = undefined; });

describe("the caret in the live editor", () => {
  it("keeps the caret at the end after Ctrl+End in the block already in source", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("Untitled", "# Untitled")], folders: [] });
    await mount();
    const ta = await open("Untitled");
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    await key(ta, "End", { ctrlKey: true });
    await type(ta, "H");
    expect(ta.value, "the first character lands where the caret was").toBe("# UntitledH");
    expect(ta.selectionStart, "and the caret follows it").toBe(11);
    for (const ch of "ello world") await type(ta, ch);
    expect(ta.value).toBe("# UntitledHello world");
  });

  it("keeps the caret at the start after Ctrl+Home in the block already in source", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("Untitled", "# Untitled")], folders: [] });
    await mount();
    const ta = await open("Untitled");
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    await key(ta, "Home", { ctrlKey: true });
    await type(ta, "X");
    expect(ta.value).toBe("X# Untitled");
    expect(ta.selectionStart).toBe(1);
  });

  it("gives a note of nothing but whitespace one textarea holding the whole note", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("Untitled", "# Untitled\n\n")], folders: [] });
    await mount();
    const ta = await open("Untitled");
    ta.focus();
    ta.setSelectionRange(0, ta.value.length);
    // Ctrl+A then Delete, as the browser delivers it: the textarea empties and React hears the input.
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(ta, "");
      ta.setSelectionRange(0, 0);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(await until((c) => c === "\n\n"), "the deletion leaves the note as whitespace").toBe("\n\n");
    const current = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Current block"]');
    expect(current?.value, "one textarea holds the whole note, as an empty note's does").toBe("\n\n");
  });

  it("keeps the order of a word typed after every character is deleted", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("Untitled", "# Untitled\n\n")], folders: [] });
    await mount();
    const ta = await open("Untitled");
    ta.focus();
    ta.setSelectionRange(0, ta.value.length);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(ta, "");
      ta.setSelectionRange(0, 0);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    for (const ch of "Hello") {
      const current = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Current block"]');
      if (!current) throw new Error("the note lost its textarea after the deletion");
      current.focus();
      // The browser puts the caret at the end of a textarea whose value the app has just replaced, which is
      // where the person's caret is after the deletion.
      if (ch === "H") current.setSelectionRange(current.value.length, current.value.length);
      await type(current, ch);
    }
    expect(await until((c) => c.endsWith("Hello")), "the word is in the order it was typed").toBe("\n\nHello");
  });


  it("keeps the source in the paragraph a character is typed at the end of", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("Two blocks", "first\n\nsecond")], folders: [] });
    await mount();
    const ta = await open("Two blocks");
    ta.focus();
    // The end of the paragraph's text, not the end of the textarea: since 1bbc297 the block owns the line
    // ending that ends it, so the value runs one character past the text and its end is the blank line.
    const textEnd = ta.value.endsWith("\n") ? ta.value.length - 1 : ta.value.length;
    ta.setSelectionRange(textEnd, textEnd);
    await type(ta, "X");
    // The block owns its terminator, so the value is the text plus that one character.
    expect(ta.value, "the character goes where the caret was, in the same block").toBe("firstX\n");
    expect(ta.dataset.unit, "and the source does not move to the block after it").toBe("0");
    expect(await until((c) => c === "firstX\n\nsecond")).toBe("firstX\n\nsecond");
  });

  it("keeps typing in the block a line break leaves the caret in", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("Two blocks", "first\n\nsecond")], folders: [] });
    await mount();
    const ta = await open("Two blocks");
    ta.focus();
    ta.setSelectionRange(2, 2);
    await act(async () => {
      const value = ta.value;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set?.call(ta, value.slice(0, 2) + "\n" + value.slice(2));
      ta.setSelectionRange(3, 3);
      ta.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    const current = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Current block"]');
    if (!current) throw new Error("the line break took the textarea away");
    current.focus();
    await type(current, "Z");
    expect(await until((c) => c.includes("Z")), "the character goes where the line break left the caret").toBe("fi\nZrst\n\nsecond");
  });

  it("still moves to another block and types there, which is what the pending selection is for", async () => {
    await writeDoc(WORKSPACE_KEY, { notes: [note("Two blocks", "first\n\nsecond")], folders: [] });
    await mount();
    const first = await open("Two blocks");
    // A block owns the line ending that ends it (1bbc297), so a value carries its terminator.
    expect(first.value).toBe("first\n");
    first.focus();
    first.setSelectionRange(0, 0);
    await key(first, "End", { ctrlKey: true });
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    const last = container.querySelector<HTMLTextAreaElement>('textarea[aria-label="Current block"]');
    if (!last) throw new Error("Ctrl+End put no block in source");
    // The note ends at "second" with no line ending after it, so this block owns none.
    expect(last.value, "Ctrl+End moves the source to the last block with text").toBe("second");
    expect(last.selectionStart).toBe(6);
    await type(last, "!");
    expect(last.value).toBe("second!");
  });
});
