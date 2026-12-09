import { describe, expect, it } from "vitest";
import { buildIdUrl, isOurs, isPreviewCache, needsReload, versionedUrl } from "./preview-freshness";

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

describe("what a preview is allowed to clean up", () => {
  const base = "/MindCraft/preview/codemirror";

  it("owns a worker registered at its own path", () => {
    expect(isOurs("https://example.test/MindCraft/preview/codemirror/", base)).toBe(true);
    expect(isOurs("https://example.test/MindCraft/preview/codemirror/sub/", base)).toBe(true);
  });

  it("does not own the app's worker at the site root", () => {
    // The installed app lives at /MindCraft/ on the same origin, and its offline copy is not the preview's
    // to take: opening a preview must not break the app he relies on.
    expect(isOurs("https://example.test/MindCraft/", base)).toBe(false);
    expect(isOurs("https://example.test/", base)).toBe(false);
  });

  it("does not own a sibling preview or a look-alike path", () => {
    expect(isOurs("https://example.test/MindCraft/preview/codemirror2/", base)).toBe(false);
    expect(isOurs("https://example.test/MindCraft/preview/", base)).toBe(false);
  });

  it("only clears caches named for the preview", () => {
    expect(isPreviewCache("mindcraft-preview-v1")).toBe(true);
    expect(isPreviewCache("mindcraft-v1")).toBe(false);
    expect(isPreviewCache("workbox-precache")).toBe(false);
  });
});
