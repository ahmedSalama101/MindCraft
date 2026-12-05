import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderChunks } from "./markdown";
import { scheduleOnIdle, useProgressiveChunks } from "./progressive";

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean;
}

type IdleWindow = {
  requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  cancelIdleCallback?: (handle: number) => void;
};

describe("work scheduled for idle", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); delete (window as IdleWindow).requestIdleCallback; delete (window as IdleWindow).cancelIdleCallback; });

  it("uses requestIdleCallback where the browser has it", () => {
    const seen: string[] = [];
    (window as IdleWindow).requestIdleCallback = (cb: () => void) => { seen.push("queued"); setTimeout(cb, 0); return 1; };
    const cancel = scheduleOnIdle(() => seen.push("ran"));
    expect(seen).toEqual(["queued"]);
    vi.runAllTimers();
    expect(seen).toEqual(["queued", "ran"]);
    cancel();
  });

  it("still runs without requestIdleCallback, which Safari and jsdom do not have", () => {
    let ran = 0;
    scheduleOnIdle(() => { ran++; });
    vi.runAllTimers();
    expect(ran).toBe(1);
  });

  it("cancels a scheduled run", () => {
    let ran = 0;
    const cancel = scheduleOnIdle(() => { ran++; });
    cancel();
    vi.runAllTimers();
    expect(ran).toBe(0);
  });
});

function Probe({ total, note }: { total: number; note: string }) {
  const [shown, showAtLeast] = useProgressiveChunks(total, note);
  return createElement(
    "div",
    null,
    createElement("span", { "data-shown": String(shown) }),
    createElement("button", { onClick: () => showAtLeast(total) }, "draw the rest now"),
  );
}

describe("a long note renders itself, with no click", () => {
  beforeEach(() => { vi.useFakeTimers(); globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
  afterEach(() => { vi.useRealTimers(); });

  const shownIn = (el: Element | null) => Number(el?.getAttribute("data-shown"));

  it("draws the first part at once, then the rest on idle until the note is whole", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement(Probe, { total: 4, note: "a1" })));
    expect(shownIn(host.querySelector("span"))).toBe(1);
    for (let i = 0; i < 3; i++) act(() => { vi.runAllTimers(); });
    expect(shownIn(host.querySelector("span"))).toBe(4);
    act(() => root.unmount());
    host.remove();
  });

  it("starts another note at its first part, and can still jump to the whole note", () => {
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement(Probe, { total: 4, note: "a1" })));
    for (let i = 0; i < 3; i++) act(() => { vi.runAllTimers(); });
    expect(shownIn(host.querySelector("span"))).toBe(4);
    act(() => root.render(createElement(Probe, { total: 4, note: "b2" })));
    expect(shownIn(host.querySelector("span"))).toBe(1);
    // the fallback: a reader who does not want to wait for idle draws the whole note at once
    const button = host.querySelector("button");
    act(() => { button?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
    expect(shownIn(host.querySelector("span"))).toBe(4);
    act(() => root.unmount());
    host.remove();
  });
});

describe("a long note is not gated behind a button", () => {
  beforeEach(() => { vi.useFakeTimers(); globalThis.IS_REACT_ACT_ENVIRONMENT = true; });
  afterEach(() => { vi.useRealTimers(); });

  it("renders a real long note, in its real chunk count, without any interaction", () => {
    // 600k characters of ordinary prose: the size that used to be sliced, and the size that now arrives
    // in several parts. The parts must appear by themselves, or chunking has turned into a reading gate.
    const content = ("A paragraph of ordinary prose, the kind a person actually writes.\n\n").repeat(10_000);
    const chunks = renderChunks(content);
    expect(chunks.length).toBeGreaterThan(1);
    const host = document.createElement("div");
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement(Probe, { total: chunks.length, note: "long" })));
    const shown = () => Number(host.querySelector("span")?.getAttribute("data-shown"));
    expect(shown()).toBe(1);
    for (let i = 0; i < chunks.length; i++) act(() => { vi.runAllTimers(); });
    expect(shown()).toBe(chunks.length);
    act(() => root.unmount());
    host.remove();
  });
});
