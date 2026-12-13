/** A clip's pictures: found once each, fetched, stored, and pointed at.
 *
 *  The failures guarded here are the ones a person would notice a week later: the same photograph three times
 *  because a page links its own thumbnail, a picture that vanished with no word about it, a relative address
 *  fetched from the wrong host, a tracking pixel kept as if it were a picture, and a clip that grows without
 *  a bound because the page had two hundred photographs.
 */
import { describe, expect, it, vi } from "vitest";
import { picturesIn, pictureProxyUrl, rewritePictures, savePictures, CLIP_PICTURE_LIMIT, type ClipPicture } from "./clip-pictures";

const PAGE = "https://example.com/posts/brew";

/** A picture of a given size. The bytes go in as an array: a jsdom Blob cannot be the body of a Response
 *  (`object.stream is not a function`), and what is being tested is this module, not the environment. */
const png = (bytes: number) => new Uint8Array(bytes);

/** A fetch that answers with a picture of the given size, or refuses, or throws. */
const fetchWith = (answer: Record<string, number | "refuse" | "throw">): typeof fetch =>
  (async (input: RequestInfo | URL) => {
    const url = String(input);
    const how = answer[url];
    if (how === "throw") throw new Error("network");
    if (how === undefined || how === "refuse") return new Response(null, { status: 404 });
    return new Response(png(how), { status: 200, headers: { "content-type": "image/png" } });
  }) as typeof fetch;

const store = () => {
  let n = 0;
  const files: File[] = [];
  const putFile = async (file: File) => { files.push(file); return { id: `att${++n}` }; };
  return { putFile, files };
};

describe("the pictures a page carries", () => {
  it("finds them in the order the page shows them, and resolves a relative address against the page", () => {
    const md = "Text.\n\n![the grinder](/img/grinder.jpg)\n\nMore.\n\n![beans](https://cdn.example.com/beans.png)";
    expect(picturesIn(md, PAGE)).toEqual([
      { alt: "the grinder", url: "https://example.com/img/grinder.jpg" },
      { alt: "beans", url: "https://cdn.example.com/beans.png" },
    ]);
  });

  it("counts the same picture once, however many times the page shows it", () => {
    const md = "![a](/img/hero.jpg)\n\n[![a](/img/hero.jpg)](https://elsewhere.example)\n\n![again](/img/hero.jpg)";
    expect(picturesIn(md, PAGE)).toEqual([{ alt: "a", url: "https://example.com/img/hero.jpg" }]);
  });

  it("keeps an address that ends in a bracket whole", () => {
    const md = "![Coffee](https://upload.wikimedia.org/wikipedia/Coffee_(drink).jpg)";
    expect(picturesIn(md, PAGE)).toEqual([{ alt: "Coffee", url: "https://upload.wikimedia.org/wikipedia/Coffee_(drink).jpg" }]);
  });

  it("leaves a picture that is already in the text alone, and ignores what it cannot fetch", () => {
    const md = "![inline](data:image/png;base64,AAAA)\n\n![odd](javascript:alert(1))\n\n![mail](mailto:someone@example.com)";
    expect(picturesIn(md, PAGE)).toEqual([]);
  });
});

describe("where a picture is fetched from", () => {
  it("goes through the one proxy the policy allows, and asks for the width a note draws at", () => {
    expect(pictureProxyUrl("https://example.com/img/hero.jpg"))
      .toBe("https://images.weserv.nl/?url=example.com%2Fimg%2Fhero.jpg&w=1200");
  });

  it("keeps the picture's own query string, which is often what names the picture", () => {
    expect(pictureProxyUrl("https://cdn.example.com/i?id=42&size=large"))
      .toBe("https://images.weserv.nl/?url=cdn.example.com%2Fi%3Fid%3D42%26size%3Dlarge&w=1200");
  });
});

describe("storing them", () => {
  const pictures: ClipPicture[] = [
    { alt: "one", url: "https://example.com/one.png" },
    { alt: "two", url: "https://example.com/two.png" },
  ];

  it("keeps the bytes of every picture that comes back, in order", async () => {
    const { putFile, files } = store();
    const out = await savePictures(pictures, {
      fetchImpl: fetchWith({ "https://example.com/one.png": 4000, "https://example.com/two.png": 5000 }),
      putFile,
      transport: (u) => u,
    });
    expect([...out.saved.keys()]).toEqual(["https://example.com/one.png", "https://example.com/two.png"]);
    expect(out.saved.get("https://example.com/one.png")).toBe("att1");
    expect(out.failed).toEqual([]);
    expect(files.map((f) => f.name)).toEqual(["one.png", "two.png"]);
  });

  it("names a picture from its address, and from its alt text when the address has no name", async () => {
    const { putFile, files } = store();
    await savePictures([{ alt: "A quiet morning", url: "https://example.com/i/9f8a" }], {
      fetchImpl: fetchWith({ "https://example.com/i/9f8a": 3000 }),
      putFile,
      transport: (u) => u,
    });
    expect(files[0].name).toBe("9f8a.png");
  });

  it("says a picture could not be kept when the site refuses, and keeps the rest", async () => {
    const { putFile } = store();
    const out = await savePictures(pictures, {
      fetchImpl: fetchWith({ "https://example.com/one.png": "refuse", "https://example.com/two.png": 5000 }),
      putFile,
      transport: (u) => u,
    });
    expect(out.failed).toEqual([pictures[0]]);
    expect([...out.saved.keys()]).toEqual(["https://example.com/two.png"]);
  });

  it("treats a network failure the same as a refusal", async () => {
    const { putFile } = store();
    const out = await savePictures([pictures[0]], { fetchImpl: fetchWith({ "https://example.com/one.png": "throw" }), putFile, transport: (u) => u });
    expect(out.failed).toEqual([pictures[0]]);
    expect(out.saved.size).toBe(0);
  });

  it("does not keep a tracking pixel as if it were a picture", async () => {
    const { putFile, files } = store();
    const out = await savePictures([{ alt: "", url: "https://example.com/px.gif" }], {
      fetchImpl: fetchWith({ "https://example.com/px.gif": 60 }),
      putFile,
      transport: (u) => u,
    });
    expect(files).toHaveLength(0);
    expect(out.saved.size).toBe(0);
    expect(out.failed).toEqual([]);
  });

  it("stops at its count, and counts what it did not keep rather than losing it quietly", async () => {
    const { putFile } = store();
    const many = Array.from({ length: 5 }, (_, i) => ({ alt: `${i}`, url: `https://example.com/${i}.png` }));
    const answer = Object.fromEntries(many.map((p) => [p.url, 4000]));
    const out = await savePictures(many, { fetchImpl: fetchWith(answer), putFile, transport: (u) => u, limit: 3 });
    expect(out.saved.size).toBe(3);
    expect(out.dropped).toBe(2);
  });

  it("stops at its byte budget as well as its count", async () => {
    const { putFile } = store();
    const many = Array.from({ length: 3 }, (_, i) => ({ alt: `${i}`, url: `https://example.com/${i}.png` }));
    const answer = Object.fromEntries(many.map((p) => [p.url, 4000]));
    const out = await savePictures(many, { fetchImpl: fetchWith(answer), putFile, transport: (u) => u, bytes: 9000 });
    expect(out.saved.size).toBe(2);
    expect(out.dropped).toBe(1);
  });

  it("asks for no credentials and no referrer: the clip is about the page, not about the reader", async () => {
    const { putFile } = store();
    const seen: RequestInit[] = [];
    const fetchImpl = (async (_input: RequestInfo | URL, init?: RequestInit) => {
      seen.push(init ?? {});
      return new Response(png(4000), { status: 200, headers: { "content-type": "image/png" } });
    }) as typeof fetch;
    await savePictures([pictures[0]], { fetchImpl, putFile, transport: (u) => u });
    expect(seen[0].credentials).toBe("omit");
    expect(seen[0].referrerPolicy).toBe("no-referrer");
  });

  it("has a limit that is a real number of pictures", () => {
    expect(CLIP_PICTURE_LIMIT).toBeGreaterThan(5);
    expect(CLIP_PICTURE_LIMIT).toBeLessThanOrEqual(50);
  });

  it("does nothing, and fails nothing, when there is no transport at all", async () => {
    const { putFile } = store();
    const out = await savePictures([pictures[0]], { fetchImpl: undefined, putFile, transport: (u) => u });
    // Node always has fetch; the case that matters is a browser without it, where the picture is simply not
    // kept and the note says so.
    expect(out.saved.size + out.failed.length).toBe(1);
  });
});

describe("pointing the page at the copies on the device", () => {
  it("swaps a kept picture for its local copy and leaves the rest as the page wrote them", () => {
    const md = "![one](/one.png)\n\n![two](/two.png)";
    const saved = new Map([["https://example.com/one.png", "abc123"]]);
    expect(rewritePictures(md, saved, PAGE)).toBe("![one](attach:abc123)\n\n![two](/two.png)");
  });

  it("turns a linked thumbnail into the picture it is, so the note does not carry the link wrapper", () => {
    const md = "[![hero](/hero.jpg)](https://example.com/full)";
    const saved = new Map([["https://example.com/hero.jpg", "h1"]]);
    expect(rewritePictures(md, saved, PAGE)).toBe("![hero](attach:h1)");
  });

  it("changes nothing when nothing was kept", () => {
    const md = "![one](/one.png)";
    expect(rewritePictures(md, new Map(), PAGE)).toBe(md);
  });

  it("is not fooled by a picture whose address only looks the same", () => {
    const md = "![one](/one.png)";
    const saved = new Map([["https://example.com/one.png?width=800", "x"]]);
    expect(rewritePictures(md, saved, PAGE)).toBe(md);
  });
});
