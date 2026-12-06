import { describe, expect, it } from "vitest";
import { TITLE_ENDPOINT, TITLE_TIMEOUT_MS, fetchPageTitle } from "./page-title";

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

describe("reading a page's title", () => {
  it("asks the reader service for the link alone, in four seconds and without credentials", async () => {
    const { fetchImpl, calls } = stub(async () => json({ data: { title: "A real title" } }));
    const title = await fetchPageTitle("https://example.com/page", { fetchImpl });
    expect(title).toBe("A real title");
    expect(calls).toHaveLength(1);
    expect(calls[0].url).toBe(`${TITLE_ENDPOINT}https://example.com/page`);
    expect(calls[0].init.headers).toEqual({ Accept: "application/json", "X-Timeout": "4" });
    expect(calls[0].init.credentials).toBe("omit");
  });

  it("is four seconds by default", () => {
    expect(TITLE_TIMEOUT_MS).toBe(4000);
  });

  it("answers null when the service refuses the page", async () => {
    const { fetchImpl } = stub(async () => json({}, 422));
    expect(await fetchPageTitle("https://example.com/", { fetchImpl })).toBeNull();
  });

  it("answers null when the body is not the shape it promises", async () => {
    const { fetchImpl } = stub(async () => json({ code: 200, data: null }));
    expect(await fetchPageTitle("https://example.com/", { fetchImpl })).toBeNull();
    const notJson = stub(async () => ({ ok: true, json: async () => { throw new Error("not json"); } }) as unknown as Response);
    expect(await fetchPageTitle("https://example.com/", { fetchImpl: notJson.fetchImpl })).toBeNull();
  });

  it("answers null when the request itself fails", async () => {
    // A CORS refusal and a dead network are the same answer here.
    const { fetchImpl } = stub(async () => { throw new TypeError("Failed to fetch"); });
    expect(await fetchPageTitle("https://example.com/", { fetchImpl })).toBeNull();
  });

  it("gives up at the timeout instead of hanging", async () => {
    const { fetchImpl } = stub(
      (_url, init) =>
        new Promise<Response>((_resolve, reject) => {
          init.signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")));
        }),
    );
    const started = Date.now();
    const title = await fetchPageTitle("https://slow.example/", { fetchImpl, timeoutMs: 40 });
    expect(title).toBeNull();
    expect(Date.now() - started).toBeGreaterThanOrEqual(30);
  });

  it("refuses a placeholder title as if nothing came back", async () => {
    const { fetchImpl } = stub(async () => json({ data: { title: "Just a moment..." } }));
    expect(await fetchPageTitle("https://example.com/", { fetchImpl })).toBeNull();
  });
});
