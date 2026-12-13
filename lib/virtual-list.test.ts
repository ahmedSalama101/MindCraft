/** The window over a list, as a person drives it.
 *
 *  lib/virtual.test.ts holds the arithmetic; this file holds the promises the drawing side makes, because
 *  those are the ones a virtualised list breaks quietly:
 *
 *  - The DOM holds a screenful, not the notebook. That is the whole point, and it is also what makes the
 *    next three promises easy to break by accident.
 *  - The keyboard reaches every row, including rows that are not drawn yet, and the row it lands on is the
 *    one that has focus and is scrolled into view.
 *  - A screen reader is told the size of the list and where each row sits in it, so "12 of 2000" is still
 *    true when only twenty rows exist on the page.
 *  - A row that has to be seen (the open note, a search result) is brought into view, and a list that is
 *    already showing it does not move under the pointer.
 */
import { act, createElement, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { VirtualList } from "@/components/VirtualList";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLElement;
let root: Root | null = null;

const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const settle = async () => { await act(async () => { await frame(); await frame(); }); };

const mount = async (element: React.ReactElement) => {
  root = createRoot(container);
  await act(async () => { root?.render(element); });
};

const rows = () => Array.from(container.querySelectorAll<HTMLElement>("[data-row]"));
const rowButtons = () => Array.from(container.querySelectorAll<HTMLButtonElement>("[data-row] button"));

const list = (count: number, extra: Partial<Parameters<typeof VirtualList>[0]> = {}) =>
  createElement(VirtualList, {
    count,
    estimate: () => 50,
    label: "Notes",
    renderRow: (i: number) => createElement("button", { type: "button" }, `row ${i}`),
    ...extra,
  });

beforeEach(() => {
  container = document.createElement("div");
  document.body.append(container);
});

afterEach(() => {
  act(() => { root?.unmount(); });
  root = null;
  container.remove();
});

describe("the window", () => {
  it("draws a screenful of a long list, not the list", async () => {
    await mount(list(2000));
    expect(rows().length).toBeGreaterThan(5);
    expect(rows().length).toBeLessThan(40);
    expect(container.textContent).toContain("row 0");
    expect(container.textContent).not.toContain("row 1999");
  });

  it("follows the scroll, so the rows under the pointer are the rows that exist", async () => {
    await mount(list(2000));
    const box = container.querySelector<HTMLElement>('[role="list"]')!;
    // 600px of viewport over 50px rows, scrolled to row 400's top.
    box.scrollTop = 20_000;
    await act(async () => { box.dispatchEvent(new Event("scroll")); });
    await settle();
    expect(container.textContent).toContain("row 400");
    expect(container.textContent).not.toContain("row 0 ");
  });

  it("keeps the box as tall as the whole list, so the scrollbar is honest", async () => {
    await mount(list(2000));
    const spacer = container.querySelector<HTMLElement>('[role="list"] > div')!;
    expect(spacer.style.height).toBe("100000px");
  });
});

describe("what a screen reader is told", () => {
  it("is a labelled list whose rows say how many there are and where each one sits", async () => {
    await mount(list(2000));
    const box = container.querySelector('[role="list"]')!;
    expect(box.getAttribute("aria-label")).toBe("Notes");
    const first = rows()[0];
    expect(first.getAttribute("role")).toBe("listitem");
    expect(first.getAttribute("aria-setsize")).toBe("2000");
    expect(first.getAttribute("aria-posinset")).toBe("1");
    const second = rows()[1];
    expect(second.getAttribute("aria-posinset")).toBe("2");
  });

  it("keeps a group's rows inside the group, with its heading as the name", async () => {
    await mount(list(100, { groups: [{ start: 0, end: 6, id: "commands", labelId: "head-commands" }], rowRole: "option", role: "listbox" }));
    const group = container.querySelector('[role="group"]')!;
    expect(group.getAttribute("aria-labelledby")).toBe("head-commands");
    expect(group.querySelectorAll('[role="option"]').length).toBe(6);
  });
});

describe("the keyboard", () => {
  it("walks from row to row, and the next row is the one that has focus", async () => {
    await mount(list(2000));
    const first = rowButtons()[0];
    first.focus();
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    await settle();
    expect(document.activeElement?.textContent).toBe("row 1");
  });

  it("reaches the end of the list from the start, which is a row the window has never drawn", async () => {
    await mount(list(2000));
    const first = rowButtons()[0];
    first.focus();
    await act(async () => {
      first.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    await settle();
    expect(document.activeElement?.textContent).toBe("row 1999");
    // And the window moved there: the row exists because the list scrolled to it.
    expect(container.textContent).toContain("row 1999");
  });

  it("does not take the arrow keys of something that is not a row", async () => {
    await mount(list(2000));
    const outside = document.createElement("input");
    container.prepend(outside);
    outside.focus();
    await act(async () => {
      outside.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    await settle();
    expect(document.activeElement).toBe(outside);
  });
});

describe("a row that has to be seen", () => {
  it("is drawn and scrolled to when the caller asks for it", async () => {
    const App = () => {
      const [active, setActive] = useState(0);
      return createElement("div", null,
        createElement("button", { type: "button", id: "go", onClick: () => setActive(1500) }, "go"),
        list(2000, { activeIndex: active }),
      );
    };
    await mount(createElement(App));
    expect(container.textContent).not.toContain("row 1500");
    await act(async () => { container.querySelector<HTMLButtonElement>("#go")!.click(); });
    await settle();
    expect(container.textContent).toContain("row 1500");
  });

  it("does not move a list that is already showing it", async () => {
    const box = () => container.querySelector<HTMLElement>('[role="list"]')!;
    await mount(list(2000, { activeIndex: 0 }));
    await settle();
    const before = box().scrollTop;
    // The same row again: a selection that is already visible must not shift the list under the pointer.
    await mount(list(2000, { activeIndex: 0, revealToken: 1 }));
    await settle();
    expect(box().scrollTop).toBe(before);
  });
});
