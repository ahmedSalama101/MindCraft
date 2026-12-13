/** The palette, mounted in jsdom and driven the way a person drives it.
 *
 *  `lib/commands/palette.test.ts` covers the matching rules in isolation. This file is about the surface
 *  those rules feed: the roles a screen reader walks, the keys a keyboard user presses, the pages inside
 *  the palette, and the capture mode that shares the box with them. The failures it guards against are the
 *  ones only the mounted component has: an `aria-activedescendant` that points at nothing, an Escape that
 *  closes the palette when it should have gone back one page, and an Enter that runs a command in the
 *  middle of an Arabic word being composed.
 */
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Palette, { type PaletteAction } from "@/components/Palette";
import { uid, type Note } from "@/lib/notes";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root;

const actions = (): PaletteAction[] => [
  { id: "new", label: "New note", hint: "note", run: vi.fn() },
  { id: "folder", label: "New folder", run: vi.fn() },
  { id: "today", label: "Open today's daily note", hint: "Daily", run: vi.fn() },
];

const note = (title: string, folder = ""): Note => ({
  id: uid(), title, content: `# ${title}\n\n`, folder, created: 1, updated: 1,
} as Note);

type Props = {
  notes?: Note[];
  actions?: PaletteAction[];
  onOpenNote?: (id: string) => void;
  onCapture?: (text: string) => void;
  onClose?: () => void;
};

const mount = async (props: Props = {}) => {
  const onOpenNote = props.onOpenNote ?? vi.fn();
  const onCapture = props.onCapture ?? vi.fn();
  const onClose = props.onClose ?? vi.fn();
  container = document.createElement("div");
  document.body.appendChild(container);
  await act(async () => {
    root = createRoot(container);
    root.render(createElement(Palette, {
      notes: props.notes ?? [],
      actions: props.actions ?? actions(),
      onOpenNote,
      onCapture,
      onClose,
    }));
  });
  return { onOpenNote, onCapture, onClose };
};

const input = () => {
  const el = container.querySelector<HTMLInputElement>('input[placeholder="Search notes or run a command"]');
  if (!el) throw new Error("the palette's search field is not on screen");
  return el;
};
const rows = () => Array.from(container.querySelectorAll<HTMLElement>('[role="option"]'));
const rowText = (el: Element) => (el.textContent ?? "").trim();
const selected = () => rows().find((el) => el.getAttribute("aria-selected") === "true");
const selectedText = () => {
  const el = selected();
  if (!el) throw new Error(`no row is selected; the rows read: ${rows().map(rowText).join(" | ")}`);
  return rowText(el);
};
/** The characters a row marks, as they are drawn. Read from the row rather than the page: a loose match
 *  marks every row it found, and a test that read the whole page would be asserting about the wrong one. */
const marked = (el: Element) => Array.from(el.querySelectorAll<HTMLElement>('[class*="bg-accent/25"]')).map(rowText);
const rowStarting = (label: string) => {
  const el = rows().find((row) => rowText(row).startsWith(label));
  if (!el) throw new Error(`no row starts with "${label}"; the rows read: ${rows().map(rowText).join(" | ")}`);
  return el;
};

/** Types into a controlled input the way React hears it: the native setter, then an input event. */
const typeInto = async (text: string) => {
  const el = input();
  await act(async () => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    setter?.call(el, text);
    el.dispatchEvent(new Event("input", { bubbles: true }));
  });
};

const press = async (key: string, init: KeyboardEventInit = {}) => {
  await act(async () => {
    input().dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }));
  });
};

const click = async (el: Element) => {
  await act(async () => { el.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
};

/** The palette closes after its exit has played, not on the frame the key landed: the surface is still in
 *  the document while it fades, and `onClose` - which is what unmounts it - is called at the end. So a test
 *  that asserts the close has to let the exit finish first. */
const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 260)); });

/** The other half of that: a surface opens one frame after it mounts, because that is the frame its
 *  transition starts from. */
const entered = () => act(async () => { await new Promise((resolve) => requestAnimationFrame(() => resolve(null))); });

beforeEach(() => { document.body.innerHTML = ""; });
afterEach(async () => {
  await act(async () => { root?.unmount(); });
  container?.remove();
});

describe("the palette's roles", () => {
  it("is a labelled combobox over a listbox, and names the row it has highlighted", async () => {
    await mount();
    const field = input();
    expect(field.getAttribute("role")).toBe("combobox");
    expect(field.getAttribute("aria-expanded")).toBe("true");
    expect(field.getAttribute("aria-autocomplete")).toBe("list");

    // The field's name comes from a real label, not from the placeholder: a placeholder is gone the moment
    // a person types, and it is not what a screen reader reads out.
    const labelId = field.getAttribute("aria-labelledby") ?? document.querySelector("label")?.getAttribute("id");
    const labelledBy = labelId ? document.getElementById(labelId) : document.querySelector("label");
    expect(labelledBy?.textContent).toBe("Search notes or run a command");

    const listbox = container.querySelector('[role="listbox"]');
    expect(listbox).not.toBeNull();
    expect(field.getAttribute("aria-controls")).toBe(listbox?.getAttribute("id"));

    // aria-activedescendant is the announcement: it has to name the row that is actually selected.
    const active = field.getAttribute("aria-activedescendant");
    expect(active).toBeTruthy();
    expect(document.getElementById(active as string)).toBe(selected());
  });

  it("groups the rows under headings, each with its own empty state", async () => {
    await mount({ notes: [note("Alpha")] });
    const groups = Array.from(container.querySelectorAll('[role="group"]'));
    expect(groups.map((g) => document.getElementById(g.getAttribute("aria-labelledby") ?? "")?.textContent)).toEqual(["Commands", "Notes"]);

    await typeInto("zzz");
    expect(container.textContent).toContain("No command matches.");
    expect(container.textContent).toContain("No note matches.");

    // With no query the notes are not searched at all, and the group says so instead of looking broken.
    await typeInto("");
    expect(container.textContent).toContain("Type to search your notes.");
  });
});

describe("the keyboard", () => {
  it("walks the rows, wraps at the ends, and jumps to the first and last with Home and End", async () => {
    await mount();
    expect(selectedText()).toContain("New note");
    await press("ArrowDown");
    expect(selectedText()).toContain("New folder");
    await press("ArrowUp");
    await press("ArrowUp");
    expect(selectedText(), "the first row wraps round to the end of the list").toContain("Open today's daily note");
    await press("Home");
    expect(selectedText()).toContain("New note");
    await press("End");
    expect(selectedText()).toContain("Open today's daily note");
  });

  it("pages with PageDown and PageUp", async () => {
    await mount();
    await press("PageDown");
    // jsdom has no layout, so the component falls back to five rows a page; the list is long enough to move.
    expect(selectedText()).not.toContain("New note");
    await press("PageUp");
    expect(selectedText()).toContain("New note");
  });

  it("runs the highlighted row on Enter and closes first", async () => {
    const acts = actions();
    const { onClose } = await mount({ actions: acts });
    await press("ArrowDown");
    await press("Enter");
    expect(acts[1].run, "the row runs at once: nothing waits for the fade").toHaveBeenCalledTimes(1);
    await settled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape at the top", async () => {
    const { onClose } = await mount();
    await press("Escape");
    await settled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps Tab inside the box instead of letting it walk into the page behind", async () => {
    await mount();
    let prevented = false;
    await act(async () => {
      const event = new KeyboardEvent("keydown", { key: "Tab", bubbles: true, cancelable: true });
      input().dispatchEvent(event);
      prevented = event.defaultPrevented;
    });
    expect(prevented).toBe(true);
  });
});

describe("a command that opens a list of its own", () => {
  const withPage = () => {
    const dark = vi.fn();
    const light = vi.fn();
    return {
      dark,
      light,
      acts: [
        { id: "theme", label: "Theme…", hint: "light or dark", sub: [
          { id: "theme:light", label: "Light", run: light },
          { id: "theme:dark", label: "Dark", run: dark },
        ] },
        { id: "new", label: "New note", run: vi.fn() },
      ] as PaletteAction[],
    };
  };

  it("opens the list in place, without closing the palette, and Escape goes back to the query that opened it", async () => {
    const { acts, dark } = withPage();
    const { onClose } = await mount({ actions: acts });
    await typeInto("theme");
    await press("Enter");

    expect(onClose, "opening a page is not a choice").not.toHaveBeenCalled();
    expect(rows().map(rowText)).toEqual(["Light", "Dark"]);
    expect(container.textContent).toContain("Theme…");

    await press("Escape");
    expect(onClose, "Escape left the page, it did not close the palette").not.toHaveBeenCalled();
    expect(input().value, "the query that opened the page is back").toBe("theme");

    await press("Enter");
    await press("ArrowDown");
    await press("Enter");
    expect(dark).toHaveBeenCalledTimes(1);
    await settled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("leaves the page on Backspace when the field is empty", async () => {
    const { acts } = withPage();
    await mount({ actions: acts });
    await typeInto("theme");
    await press("Enter");
    expect(rows().map(rowText)).toEqual(["Light", "Dark"]);
    await press("Backspace");
    expect(container.textContent, "the page is gone").not.toContain("Back to the list");
    expect(input().value, "and the query that opened it is back").toBe("theme");
    expect(rows().map(rowText).some((t) => t.startsWith("Theme…"))).toBe(true);
    expect(rows().map(rowText)).not.toContain("Light");
  });
});

describe("an input method", () => {
  it("does not run a command with the Enter that accepts a candidate", async () => {
    const acts = actions();
    const { onClose } = await mount({ actions: acts });
    await act(async () => { input().dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true })); });
    await typeInto("مل");
    await press("Enter", { isComposing: true });
    expect(acts[0].run, "the composing Enter belongs to the keyboard, not to the palette").not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();

    // Once composition ends the same key runs the row again.
    await act(async () => { input().dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "مل" })); });
    // A query the commands actually answer, so the Enter has a row to run and the test cannot pass by
    // there being nothing to run.
    await typeInto("new");
    await press("Enter");
    expect(acts[0].run).toHaveBeenCalledTimes(1);
  });

  it("ignores the 229 keyCode older browsers report while composing", async () => {
    const acts = actions();
    await mount({ actions: acts });
    await press("Enter", { keyCode: 229 });
    expect(acts[0].run).not.toHaveBeenCalled();
  });
});

describe("notes", () => {
  it("finds a note by its title and marks the characters that matched", async () => {
    const notes = [note("Project plan", "Work"), note("Reading list")];
    const { onOpenNote } = await mount({ notes });
    await typeInto("plan");
    const row = rows().find((el) => rowText(el).startsWith("Project plan"));
    expect(row, "the note should be in the results").toBeTruthy();
    expect(marked(row as Element)).toEqual(["plan"]);
    await click(row as HTMLElement);
    expect(onOpenNote).toHaveBeenCalledWith(notes[0].id);
  });

  it("finds an Arabic note typed without its marks, and marks whole words so the letters stay joined", async () => {
    const notes = [note("ملاحظة محمد"), note("ملاحظات الاجتماع")];
    await mount({ notes });
    await typeInto("حم");
    expect(marked(rowStarting("ملاحظة محمد")), "the marked run is a whole word, not two letters cut out of it").toEqual(["محمد"]);

    await typeInto("اجتماع");
    // "ل" joins forward into "ا", so a mark that started at the alef would cut the join and draw the word in
    // two pieces. The mark takes the letter that joins to it.
    expect(marked(rowStarting("ملاحظات الاجتماع"))).toEqual(["لاجتماع"]);
  });
});

describe("quick capture", () => {
  it("still writes what was typed into today's note", async () => {
    const { onCapture, onClose } = await mount();
    const open = Array.from(container.querySelectorAll("button")).find((b) => rowText(b) === "Quick capture…");
    expect(open, "the capture entry point is part of the palette").toBeTruthy();
    await click(open as HTMLElement);

    const area = container.querySelector("textarea");
    expect(area, "capture is a text area, not the search field").not.toBeNull();
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
      setter?.call(area as HTMLTextAreaElement, "buy milk");
      (area as HTMLTextAreaElement).dispatchEvent(new Event("input", { bubbles: true }));
    });
    const save = Array.from(container.querySelectorAll("button")).find((b) => rowText(b) === "Save");
    await click(save as HTMLElement);
    expect(onCapture, "the words are taken at once, whatever the surface is doing").toHaveBeenCalledWith("buy milk");
    await settled();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe("leaving", () => {
  it("turns to leave on the frame it is dismissed, and is gone once the exit has played", async () => {
    const { onClose } = await mount();
    const dialog = () => container.querySelector<HTMLElement>('[role="dialog"][aria-label="Command palette"]');
    await entered();
    expect(dialog()?.dataset.state, "an open palette is open").toBe("open");
    await press("Escape");
    expect(onClose, "nothing is unmounted on the frame the key lands").not.toHaveBeenCalled();
    expect(dialog()?.dataset.state, "it is drawn in its leaving state").toBe("closed");
    expect(dialog()?.parentElement?.className, "and it takes no pointer while it goes").toContain("motion-leaving");
    await settled();
    expect(onClose, "the caller is told to unmount once the exit is over").toHaveBeenCalledTimes(1);
  });
});
