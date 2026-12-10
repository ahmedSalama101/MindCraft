import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

// The worker itself is plain JavaScript in public/, so the only way to test what it actually does is to run it
// with a stub of the globals a service worker sees. This reads the real file: a rule added to public/sw.js and
// not to this test is a rule nothing checks.
const SRC = readFileSync(resolve(process.cwd(), "public/sw.js"), "utf8");
const ORIGIN = "https://example.test";
const SCOPE = `${ORIGIN}/MindCraft/`;
const ROOT = SCOPE;

type FakeRequest = { url: string; method: string; mode: string };
type FetchListener = (e: { request: FakeRequest; respondWith: (p: Promise<Response>) => void }) => void;

const nav = (url = ROOT): FakeRequest => ({ url, method: "GET", mode: "navigate" });
const asset = (path: string): FakeRequest => ({ url: `${SCOPE}${path}`, method: "GET", mode: "cors" });

function boot(fetchImpl: (req: FakeRequest) => Promise<Response>) {
  const entries = new Map<string, Response>();
  const key = (r: FakeRequest | string) => (typeof r === "string" ? new URL(r, SCOPE).href : r.url);
  const cache = {
    put: async (req: FakeRequest, res: Response) => { entries.set(key(req), res); },
    match: async (r: FakeRequest | string) => entries.get(key(r))?.clone(),
    keys: async () => [...entries.keys()].map((u) => ({ url: u, method: "GET", mode: "cors" })),
    delete: async (r: FakeRequest | string) => entries.delete(key(r)),
    addAll: async (urls: string[]) => { for (const u of urls) entries.set(key(u), await fetchImpl({ url: key(u), method: "GET", mode: "cors" })); },
  };
  const cachesMock = {
    open: async () => cache,
    keys: async () => ["mindcraft-v1"],
    delete: async () => true,
    match: async (r: FakeRequest | string) => entries.get(key(r))?.clone(),
  };
  const listeners = new Map<string, (e: unknown) => void>();
  const selfMock = {
    addEventListener: (t: string, fn: (e: unknown) => void) => { listeners.set(t, fn); },
    skipWaiting: () => {},
    clients: { claim: async () => {} },
    registration: { scope: SCOPE },
  };
  const load = new Function("self", "caches", "fetch", "location", SRC) as (...args: unknown[]) => void;
  load(selfMock, cachesMock, fetchImpl, { origin: ORIGIN });
  const settle = () => new Promise((r) => setTimeout(r, 0));
  const fire = (req: FakeRequest): Promise<Response> | undefined => {
    let out: Promise<Response> | undefined;
    (listeners.get("fetch") as FetchListener)({ request: req, respondWith: (p) => { out = p; } });
    // Claim the rejection now: a caller that checks it later still sees it, and an unhandled rejection here
    // would fail the test for the wrong reason.
    out?.catch(() => {});
    return out;
  };
  // For the tests that expect the worker to answer: a worker that says nothing has failed the test's premise.
  const respond = async (req: FakeRequest) => {
    const p = fire(req);
    if (!p) throw new Error("the worker did not answer this request");
    return p;
  };
  return { entries, fire, respond, settle, key };
}

describe("the service worker's cache", () => {
  it("stores a page it fetched successfully", async () => {
    const w = boot(async () => new Response("<html>ok</html>", { status: 200 }));
    const res = await w.respond(nav());
    await w.settle();
    expect(res.status).toBe(200);
    expect(w.entries.get(ROOT)?.status).toBe(200);
  });

  it("does not store a 404 a navigation got during a deploy", async () => {
    const w = boot(async () => new Response("404", { status: 404 }));
    const res = await w.respond(nav());
    await w.settle();
    // The user still sees what the network said this time; the cache just must not keep it.
    expect(res.status).toBe(404);
    expect(w.entries.size).toBe(0);
  });

  it("never answers a navigation from a 404 an older worker cached", async () => {
    const w = boot(async () => { throw new Error("offline"); });
    w.entries.set(ROOT, new Response("404", { status: 404 }));
    // Nothing usable is cached, so the request fails rather than showing a 404 page as if it were the app.
    const err = await w.respond(nav()).then(() => undefined, (e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
  });

  it("falls back to the cached shell when offline and the shell is good", async () => {
    const w = boot(async () => { throw new Error("offline"); });
    w.entries.set(ROOT, new Response("<html>shell</html>", { status: 200 }));
    const res = await w.respond(nav());
    expect(res.status).toBe(200);
    expect(await res.text()).toContain("shell");
  });

  it("does not serve a cached 404 for an asset, and replaces it with the good one", async () => {
    const w = boot(async () => new Response("chunk", { status: 200 }));
    w.entries.set(`${SCOPE}_next/static/chunks/a.js`, new Response("404", { status: 404 }));
    const res = await w.respond(asset("_next/static/chunks/a.js"));
    await w.settle();
    expect(res.status).toBe(200);
    expect(await res.text()).toBe("chunk");
    expect(w.entries.get(`${SCOPE}_next/static/chunks/a.js`)?.status).toBe(200);
  });

  it("does not store a failed asset fetch", async () => {
    const w = boot(async () => new Response("404", { status: 404 }));
    const res = await w.respond(asset("_next/static/chunks/gone.js"));
    await w.settle();
    expect(res.status).toBe(404);
    expect(w.entries.size).toBe(0);
  });

  it("leaves the preview's requests alone", async () => {
    const w = boot(async () => new Response("preview", { status: 200 }));
    const out = w.fire({ url: `${SCOPE}preview/index.html`, method: "GET", mode: "navigate" });
    // The worker hands the request straight to the network: it never answers it itself.
    expect(out).toBeUndefined();
    expect(w.entries.size).toBe(0);
  });
});
