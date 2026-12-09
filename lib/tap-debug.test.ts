import { describe, expect, it } from "vitest";
import { debugFlag, deviceLine, eventLine, targetName } from "./tap-debug";

describe("debugFlag", () => {
  it("turns on for ?debug=1", () => {
    expect(debugFlag("?debug=1")).toBe(true);
    expect(debugFlag("?a=1&debug=1")).toBe(true);
  });

  it("stays off for anything else", () => {
    expect(debugFlag("")).toBe(false);
    expect(debugFlag("?debug=0")).toBe(false);
    expect(debugFlag("?debug")).toBe(false);
    expect(debugFlag("?debug=true")).toBe(false);
    expect(debugFlag("#debug=1")).toBe(false);
  });
});

describe("eventLine", () => {
  it("names the event and what it landed on", () => {
    expect(eventLine({ type: "pointerdown", target: "p", prevented: false, stopped: false })).toBe("pointerdown p");
  });

  it("says when something cancelled the event", () => {
    expect(eventLine({ type: "mousedown", target: "div.prose-md", prevented: true, stopped: false })).toBe("mousedown div.prose-md prevented");
  });

  it("says when something stopped the event reaching the end", () => {
    expect(eventLine({ type: "touchstart", target: "span", prevented: false, stopped: true })).toBe("touchstart span STOPPED");
  });

  it("says both when both happened", () => {
    expect(eventLine({ type: "click", target: "p", prevented: true, stopped: true })).toBe("click p prevented STOPPED");
  });
});

describe("targetName", () => {
  it("uses the tag and the first class", () => {
    expect(targetName({ tagName: "DIV", className: "prose-md min-h-0" })).toBe("div.prose-md");
  });

  it("copes with an element with no class and with nothing at all", () => {
    expect(targetName({ tagName: "P", className: "" })).toBe("p");
    expect(targetName(null)).toBe("null");
    expect(targetName({ tagName: "svg", className: { baseVal: "x" } })).toBe("svg");
  });
});

describe("deviceLine", () => {
  it("puts the size, the display mode and the agent on one line", () => {
    expect(deviceLine({ width: 393, height: 727, dpr: 2.75, standalone: true, agent: "Mozilla/5.0 (Linux; Android 14) Chrome/131" }))
      .toBe("393x727 dpr2.75 PWA Mozilla/5.0 (Linux; Android 14) Chrome/131");
  });
});
