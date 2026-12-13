/** A page, read through a reader service: what it is called, and what it says.
 *
 *  A static export served from GitHub Pages has no server, and a browser cannot read another site's page
 *  directly: the request would be cross-origin and the response has no CORS headers. So the page is asked
 *  for from a service that fetches it and answers with JSON, and r.jina.ai is the one that was measured
 *  working from a browser with no key: `{ code, status, data: { title, description, url, content } }`, in
 *  about 0.2-3 s for the pages tried, and a plain non-200 when it cannot read one. `data.content` is the
 *  page as markdown, in the page's own language and its own direction, and it is the whole reason a
 *  bookmark keeps a page rather than only its name.
 *
 *  The link is the only thing sent. It goes in the path of a GET to r.jina.ai, so it reaches a third party
 *  and stays in their logs on their terms; nothing else about the person, the note or the device is sent.
 *
 *  Everything here fails to `null`. A page that cannot be read is not an error: the bookmark is already
 *  made with its link, and a lookup that fails must not block, retry, or say anything loud.
 */
import { usableTitle } from "./bookmark-url";

/** Ten seconds, which is a page's own load plus the reader's work on it. The note exists before this
 *  starts, so the budget only decides whether the page arrives at all: four seconds was enough for a
 *  title and is not enough for a page, and a page that is slow is still worth having. */
export const READ_TIMEOUT_MS = 10_000;
export const READ_ENDPOINT = "https://r.jina.ai/";

/** What came back: a page's name, its text, or both. `null` from `fetchPage` means neither did. */
export type PageRead = { title: string | null; content: string | null };

type Options = {
  /** For tests, and for anything that needs a different transport. Defaults to the page's own `fetch`. */
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
};

/** The reader's own heading lines, which describe the request rather than the page. Some answers carry them
 *  in front of the text: `Title: …`, `URL Source: …`, `Published Time: …`, `Markdown Content:`. */
const READER_HEADER = /^(?:Title|URL Source|Published Time|Markdown Content):/;

/** The page's text as the service handed it over, minus the lines that are about the request. Null when
 *  there is no text to keep, which is the same answer as a page that could not be read. */
export function usableContent(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const lines = raw.replace(/\r\n?/g, "\n").split("\n");
  let at = 0;
  while (at < lines.length) {
    const line = lines[at].trim();
    if (!line) { at++; continue; }
    if (!READER_HEADER.test(line)) break;
    at++;
  }
  const text = lines.slice(at).join("\n").trim();
  return text || null;
}

/** The page, or null when the service could not read it. Never throws, never takes longer than the timeout. */
export async function fetchPage(url: string, options: Options = {}): Promise<PageRead | null> {
  const doFetch = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  if (!doFetch) return null;
  const timeoutMs = options.timeoutMs ?? READ_TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  options.signal?.addEventListener("abort", onAbort);
  try {
    const res = await doFetch(`${READ_ENDPOINT}${url}`, {
      // JSON, and the server's own page-load budget, so a slow page is given up on there as well as here.
      headers: { Accept: "application/json", "X-Timeout": String(Math.ceil(timeoutMs / 1000)) },
      signal: controller.signal,
      // No cookies, no credentials: the request is about a public page, not about the person asking.
      credentials: "omit",
      mode: "cors",
    });
    if (!res.ok) return null;
    const body = (await res.json()) as { data?: { title?: unknown; content?: unknown } };
    const title = usableTitle(typeof body?.data?.title === "string" ? body.data.title : null);
    const content = usableContent(body?.data?.content);
    // An answer that carries neither is the same as no answer, so a bookmark made from it is its link.
    if (!title && !content) return null;
    return { title, content };
  } catch {
    // A refusal, a CORS failure, an abort, or JSON that is not JSON: all the same answer here.
    return null;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onAbort);
  }
}
