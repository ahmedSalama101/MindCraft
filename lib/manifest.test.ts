import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

/** The manifest is what makes the app installable and what tells the operating system it can receive a
 *  share. It is a file no type checks, so it is read here the way the browser reads it: as JSON, with the
 *  fields the app actually depends on asserted rather than assumed. */
const manifest = JSON.parse(readFileSync(resolve(process.cwd(), "public/manifest.webmanifest"), "utf8")) as {
  start_url: string;
  scope: string;
  display: string;
  share_target?: { action: string; method: string; params: Record<string, string> };
  shortcuts?: { name: string; url: string }[];
};

describe("the web app manifest", () => {
  it("is a standalone app at the root of its own scope", () => {
    expect(manifest.display).toBe("standalone");
    expect(manifest.start_url).toBe("./");
    expect(manifest.scope).toBe("./");
  });

  it("accepts a share, by GET, into the page the app already opens", () => {
    // A static export has no server to take a POST, so the share arrives as a query string on the app's own
    // URL. A share_target pointing anywhere else would be a promise the app cannot keep.
    expect(manifest.share_target).toBeDefined();
    expect(manifest.share_target?.method).toBe("GET");
    expect(manifest.share_target?.action).toBe(manifest.start_url);
    expect(manifest.share_target?.params).toEqual({ title: "title", text: "text", url: "url" });
  });

  it("offers launcher shortcuts that name work the app can do", () => {
    const urls = (manifest.shortcuts ?? []).map((shortcut) => shortcut.url);
    expect(urls).toContain("./?action=new");
    expect(urls).toContain("./?action=search");
  });
});
