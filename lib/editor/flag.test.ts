import { describe, expect, it } from "vitest";
import { DEFAULT_SURFACE, SURFACE_KEY, asSurface, rememberLinkedSurface, resolveSurface } from "./flag";

describe("which surface a note opens on", () => {
  it("defaults to the old editor, so a visitor who asked for nothing keeps what they had", () => {
    expect(DEFAULT_SURFACE).toBe("blocks");
    expect(resolveSurface(null, null)).toBe("blocks");
    expect(resolveSurface(undefined, undefined)).toBe("blocks");
  });

  it("follows the link over what the device remembered", () => {
    expect(resolveSurface("codemirror", null)).toBe("codemirror");
    expect(resolveSurface("codemirror", "blocks")).toBe("codemirror");
    expect(resolveSurface("blocks", "codemirror")).toBe("blocks");
  });

  it("falls back to what the device remembered when there is no link", () => {
    expect(resolveSurface(null, "codemirror")).toBe("codemirror");
  });

  it("ignores a value that names no surface this build has", () => {
    expect(asSurface("typora")).toBeNull();
    expect(asSurface("")).toBeNull();
    expect(resolveSurface("typora", "codemirror")).toBe("codemirror");
    expect(resolveSurface("typora", "typora")).toBe("blocks");
  });
});

describe("rememberLinkedSurface: the link is written down before anything reloads", () => {
  it("writes the surface the address names, so a reload that loses the query string cannot strand the device", () => {
    window.history.replaceState(null, "", "/MindCraft/preview/cm2/?editor=codemirror");
    window.localStorage.removeItem(SURFACE_KEY);
    rememberLinkedSurface();
    expect(window.localStorage.getItem(SURFACE_KEY)).toBe("codemirror");
  });

  it("keeps what the device remembered when the address names no surface", () => {
    window.history.replaceState(null, "", "/MindCraft/preview/cm2/?v=1796834821");
    window.localStorage.setItem(SURFACE_KEY, "codemirror");
    rememberLinkedSurface();
    expect(window.localStorage.getItem(SURFACE_KEY)).toBe("codemirror");
  });

  it("ignores a value that names no surface this build has", () => {
    window.history.replaceState(null, "", "/MindCraft/preview/cm2/?editor=typora");
    window.localStorage.setItem(SURFACE_KEY, "blocks");
    rememberLinkedSurface();
    expect(window.localStorage.getItem(SURFACE_KEY)).toBe("blocks");
  });
});
