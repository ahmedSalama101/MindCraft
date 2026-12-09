import { describe, expect, it } from "vitest";
import { buildIdUrl, needsReload, versionedUrl } from "./preview-freshness";

describe("a preview noticing a new build", () => {
  it("reloads when the live build is not the one running", () => {
    expect(needsReload("abc123", "def456")).toBe(true);
  });

  it("stays put when they are the same", () => {
    expect(needsReload("abc123", "abc123")).toBe(false);
  });

  it("stays put when either id is missing, rather than reloading forever", () => {
    expect(needsReload("", "def456")).toBe(false);
    expect(needsReload("abc123", "")).toBe(false);
    expect(needsReload("", "")).toBe(false);
  });

  it("asks for the id without a cache in the way", () => {
    expect(buildIdUrl("/MindCraft/preview/codemirror", 1234)).toBe("/MindCraft/preview/codemirror/build-id.txt?t=1234");
  });

  it("reloads into a URL no cache has answered before", () => {
    const url = versionedUrl("https://example.test/preview/codemirror/?editor=codemirror", "def456");
    expect(url).toContain("v=def456");
    expect(url).toContain("editor=codemirror");
  });
});
