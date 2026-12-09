import { describe, expect, it } from "vitest";
import { DEFAULT_SURFACE, asSurface, resolveSurface } from "./flag";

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
