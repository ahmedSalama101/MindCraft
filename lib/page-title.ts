/** The page's own title, read through a reader service.
 *
 *  A static export served from GitHub Pages has no server, and a browser cannot read another site's page
 *  directly: the request would be cross-origin and the response has no CORS headers. So the title is asked
 *  for from a service that fetches the page and answers with JSON, and r.jina.ai is the one that was measured
 *  working from a browser with no key: `{ code, status, data: { title, description, url, content } }`, in
 *  about 0.2-1.5 s for the pages tried, and a plain non-200 when it cannot read one.
 *
 *  The link is the only thing sent. It goes in the path of a GET to r.jina.ai, so it reaches a third party
 *  and stays in their logs on their terms; nothing else about the person, the note or the device is sent.
 *
 *  Everything here fails to `null`. A title is a nicety: the bookmark is already made with a name derived
 *  from the address, and a lookup that fails must not block, retry, or say anything loud.
 */
import { usableTitle } from "./bookmark-url";

/** Four seconds, the budget the surface was given: the note is created at once, so this only decides whether
 *  a nicer name arrives later. */
export const TITLE_TIMEOUT_MS = 4000;
export const TITLE_ENDPOINT = "https://r.jina.ai/";

type Options = {
  /** For tests, and for anything that needs a different transport. Defaults to the page's own `fetch`. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
};

/** The page's title, or null. Never throws, never takes longer than the timeout. */
export async function fetchPageTitle(url: string, options: Options = {}): Promise<string | null> {
  const doFetch = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!doFetch) return null;
  const timeoutMs = options.timeoutMs ?? TITLE_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort);
  try {
    const res = await doFetch(`${TITLE_ENDPOINT}${url}`, {
      // JSON, and the server's own page-load budget, so a slow page is given up on there as well as here.
      headers: { Accept: "application/json", "X-Timeout": String(Math.ceil(timeoutMs / 1000)) },
      signal: controller.signal,
      // No cookies, no credentials: the request is about a public page, not about the person asking.
      credentials: "omit",
      mode: "cors",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { title?: unknown } };
    return usableTitle(typeof body?.data?.title === "string" ? body.data.title : null);
  } catch {
    // A refusal, a CORS failure, an abort, or JSON that is not JSON: all the same answer here.
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}
