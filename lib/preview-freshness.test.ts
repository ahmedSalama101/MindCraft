import { describe, expect, it } from "vitest";
import { buildIdUrl, isOurs, isPreviewCache, looksLikeBuildId, needsReload, shouldReload, versionedUrl } from "./preview-freshness";

describe("a preview noticing a new build", () => {
  it("reloads when the live build is not the one running", () => {
    expect(needsReload("1796832557", "1796832850")).toBe(true);
  });

  it("stays put when they are the same", () => {
    expect(needsReload("1796832557", "1796832557")).toBe(false);
  });

  it("stays put when either id is missing, rather than reloading forever", () => {
    expect(needsReload("", "1796832850")).toBe(false);
    expect(needsReload("1796832557", "")).toBe(false);
    expect(needsReload("", "")).toBe(false);
  });

  it("does not treat an error page served as an id as a build", () => {
    // A CDN answers build-id.txt with its own HTML and a 200: reloading into ?v=<!DOCTYPE html> is a page
    // that reloads itself on every load.
    expect(looksLikeBuildId("<!DOCTYPE html><html>")).toBe(false);
    expect(needsReload("1796832557", "<!DOCTYPE html>")).toBe(false);
    expect(needsReload("1796832557", "1796832850\n")).toBe(false);
  });

  it("reloads at most once per build, even when a cache keeps answering with the old page", () => {
    const href = "https://example.test/preview/codemirror/?editor=codemirror";
    expect(shouldReload("1796832557", "1796832850", href, null)).toBe(true);
    // The tab already went there, and the old page came back: asking again would loop.
    expect(shouldReload("1796832557", "1796832850", href, "1796832850")).toBe(false);
    // Already on the URL the reload would go to.
    expect(shouldReload("1796832557", "1796832850", `${href}&v=1796832850`, null)).toBe(false);
    // A different build later in the same tab is a new chance.
    expect(shouldReload("1796832557", "1796833000", href, "1796832850")).toBe(true);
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
