/** A clipped page, from the reader's answer to the note's body.
 *
 *  This is the whole path a person's clip takes (components/App.tsx calls exactly this), so what is asserted
 *  here is what the note ends up saying: the link first, the page's text with its pictures pointing at the
 *  device, a line naming the pictures that could not be kept, and the video still reachable as a link.
 */
import { describe, expect, it } from "vitest";
import { clippedBody } from "./clip";
import { picturesUnsaved } from "./bookmark-note";

const PAGE = "https://example.com/posts/brew";

/** A fetch that answers with a picture, or refuses, per address. */
const fetchWith = (answer: Record<string, number | "refuse">): typeof fetch =>
  (async (input: RequestInfo | URL) => {
    const how = answer[String(input)];
    if (how === undefined || how === "refuse") return new Response(null, { status: 404 });
    return new Response(new Uint8Array(how), { status: 200, headers: { "content-type": "image/jpeg" } });
  }) as typeof fetch;

const store = () => {
  let n = 0;
  const putFile = async () => ({ id: `att${++n}` });
  return putFile;
};

describe("the body a clip keeps", () => {
  it("keeps the page's pictures on the device and points the note at them", async () => {
    const content = [
      "Grind the beans.",
      "",
      "![the grinder](/img/grinder.jpg)",
      "",
      "Pour the water.",
    ].join("\n");
    const body = await clippedBody(PAGE, { title: "How to brew", content }, { fetchImpl: fetchWith({ "https://example.com/img/grinder.jpg": 4000 }), putFile: store(), transport: (u) => u });
    expect(body).toBe(`${PAGE}\n\nGrind the beans.\n\n![the grinder](attach:att1)\n\nPour the water.`);
  });

  it("says how many pictures were not kept, above the page, and keeps the text either way", async () => {
    const content = "Text.\n\n![one](/one.jpg)\n\n![two](/two.jpg)";
    // The second picture comes back; the first is refused, which is the ordinary case: a page's own host
    // sends no CORS headers for its images, a CDN often does.
    const body = await clippedBody(PAGE, { title: "Brew", content }, { fetchImpl: fetchWith({ "https://example.com/two.jpg": 4000 }), putFile: store(), transport: (u) => u });
    expect(body.startsWith(`${PAGE}\n\n${picturesUnsaved(1)}\n\n`)).toBe(true);
    expect(body).toContain("Text.");
    expect(body).toContain("![two](attach:att1)");
    // The one that was not kept is gone from the body rather than left as a picture the renderer refuses to
    // draw; the line above the page is what tells the person it was there.
    expect(body).not.toContain("/one.jpg");
  });

  it("keeps a video as a link, because a clip cannot hold a video and a person can still watch it", async () => {
    const content = "Watch it:\n\n[The whole talk](https://videos.example.com/talk.mp4)";
    const body = await clippedBody(PAGE, { title: "A talk", content }, { fetchImpl: fetchWith({}), putFile: store(), transport: (u) => u });
    expect(body).toContain("[The whole talk](https://videos.example.com/talk.mp4)");
  });

  it("does not repeat a picture the page shows three times", async () => {
    const content = "![a](/hero.jpg)\n\n[![a](/hero.jpg)](https://example.com/full)\n\n![a](/hero.jpg)";
    const putFile = store();
    const asked: string[] = [];
    const fetchImpl = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return new Response(new Uint8Array(4000), { status: 200, headers: { "content-type": "image/jpeg" } });
    }) as typeof fetch;
    const body = await clippedBody(PAGE, { title: "Brew", content }, { fetchImpl, putFile, transport: (u) => u });
    expect(asked).toEqual(["https://example.com/hero.jpg"]);
    expect(body.match(/attach:att1/g)).toHaveLength(3);
  });

  it("leaves a page with no pictures exactly as it was", async () => {
    const body = await clippedBody(PAGE, { title: "Brew", content: "Just words." }, { fetchImpl: fetchWith({}), putFile: store(), transport: (u) => u });
    expect(body).toBe(`${PAGE}\n\nJust words.`);
  });

  it("says the page could not be read when there is no page", async () => {
    const body = await clippedBody(PAGE, null, { fetchImpl: fetchWith({}), putFile: store(), transport: (u) => u });
    expect(body).toBe(`${PAGE}\n\n> This page could not be read. Open the link to read it.`);
  });
});
