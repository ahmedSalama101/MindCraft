import { describe, expect, it } from "vitest";
import { READ_ENDPOINT, READ_TIMEOUT_MS, fetchPage, usableContent } from "./page-read";

type Call = { url: string; init: RequestInit };

/** A `fetch` that records what it was asked for and answers with `handler`. */
function stub(handler: (url: string, init: RequestInit) => Promise<Response>): { fetchImpl: typeof fetch; calls: Call[] } {
  const calls: Call[] = [];
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return handler(url, init ?? {});
  }) as unknown as typeof fetch;
  return { fetchImpl, calls };
}

const json = (body: unknown, status = 200): Response =>
  ({ ok: status >= 200 && status < 300, status, json: async () => body }) as unknown as Response;

describe("reading a page", () => {
  it("asks the reader service for the link alone, without credentials", async () => {
    const { fetchImpl, calls } = stub(async () => json({ data: { title: "A real title", content: "The page." } }));
    const page = await fetchPage("https://example.com/page", { fetchImpl });
    expect(page).toEqual({ title: "A real title", content: "The page." });
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${READ_ENDPOINT}https://example.com/page`);
    expect(calls[0].init.headers).toEqual({ Accept: "application/json", "X-Timeout": "10" });
    expect(calls[0].init.credentials).toBe("omit");
    // Nothing about the person, the note or the device goes with it.
    expect(calls[0].init.method).toBeUndefined();
    expect(calls[0].init.body).toBeUndefined();
  });

  it("is ten seconds by default", () => {
    expect(READ_TIMEOUT_MS).toBe(10_000);
  });

  it("answers null when the service refuses the page", async () => {
    const { fetchImpl } = stub(async () => json({ data: null }, 422));
    expect(await fetchPage("https://example.com/", { fetchImpl })).toBeNull();
  });

  it("answers null when the body is not the shape it promises", async () => {
    const { fetchImpl } = stub(async () => json({ code: 200, data: null }));
    expect(await fetchPage("https://example.com/", { fetchImpl })).toBeNull();
    const notJson = stub(async () => ({ ok: true, json: async () => { throw new Error("not json"); } }) as unknown as Response);
    expect(await fetchPage("https://example.com/", { fetchImpl: notJson.fetchImpl })).toBeNull();
  });

  it("answers null when the request itself fails", async () => {
    // A CORS refusal and a dead network are the same answer here.
    const { fetchImpl } = stub(async () => { throw new TypeError("Failed to fetch"); });
    expect(await fetchPage("https://example.com/", { fetchImpl })).toBeNull();
  });

  it("gives up at the timeout instead of hanging", async () => {
    const { fetchImpl } = stub(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    const started = Date.now();
    const page = await fetchPage("https://slow.example/", { fetchImpl, timeoutMs: 40 });
    expect(page).toBeNull();
    expect(Date.now() - started).toBeGreaterThanOrEqual(30);
  });

  it("refuses a placeholder title and keeps the text it came with", async () => {
    const { fetchImpl } = stub(async () => json({ data: { title: "Just a moment...", content: "Real words." } }));
    expect(await fetchPage("https://example.com/", { fetchImpl })).toEqual({ title: null, content: "Real words." });
  });

  it("keeps a page whose title is missing", async () => {
    const { fetchImpl } = stub(async () => json({ data: { content: "Real words." } }));
    expect(await fetchPage("https://example.com/", { fetchImpl })).toEqual({ title: null, content: "Real words." });
  });

  it("keeps a page whose text is missing, so the bookmark still gets its name", async () => {
    const { fetchImpl } = stub(async () => json({ data: { title: "A real title" } }));
    expect(await fetchPage("https://example.com/", { fetchImpl })).toEqual({ title: "A real title", content: null });
  });
});

describe("the page's text as the service hands it over", () => {
  it("drops the lines that describe the request rather than the page", () => {
    const raw = "Title: Coffee\n\nURL Source: https://example.com/coffee\n\nMarkdown Content:\nThe beans are roasted.";
    expect(usableContent(raw)).toBe("The beans are roasted.");
  });

  it("keeps a page that opens with its own words", () => {
    expect(usableContent("\n\n  The beans are roasted.  \n")).toBe("The beans are roasted.");
  });

  it("is null for text that is not text", () => {
    expect(usableContent(undefined)).toBeNull();
    expect(usableContent(42)).toBeNull();
    expect(usableContent("   \n\n ")).toBeNull();
  });

  it("keeps Arabic, its punctuation and its direction as they came", () => {
    const arabic = "**ٱلْخَطُّ ٱلْعَرَبِيّ** هو فنُّ الكتابة.\n\n> «العلمُ نورٌ»\n\n١٢٣٤٥";
    expect(usableContent(arabic)).toBe(arabic);
  });
});
