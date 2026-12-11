/** The pictures a clipped page keeps.
 *
 *  A bookmark keeps the page's text and used to throw its pictures away, because a remote picture is never
 *  loaded: the CSP names no image host and the renderer refuses every image that is not a file on the device
 *  (lib/markdown.ts). That rule is the right one for a local-first app - a note that reaches out to a
 *  stranger's server when it is opened is a note that tells that server when it was read - so the answer is
 *  not to allow remote pictures. It is to fetch them once, while the page is being clipped, and keep the
 *  bytes on the device the same way a pasted picture is kept (lib/attachments.ts, `attach:<id>`).
 *
 *  Three things this file is careful about:
 *
 *  - A page repeats its pictures. The same hero image appears as a thumbnail, as a figure, and inside a link;
 *    each one is downloaded once and written once, because a note with the same picture three times is a
 *    note that looks broken.
 *  - A clip is not allowed to grow without a bound. A page can carry a hundred photographs, and every byte
 *    goes into the same browser database as the notes, so the count, the size of one picture and the whole
 *    clip are all capped. What is not kept is named in the note rather than silently missing.
 *  - A picture that cannot be fetched is not an error. Most sites do not send CORS headers for their images,
 *    so a browser cannot read them; the clip keeps a link to the picture instead, and one line at the top of
 *    the page says how many were not saved for offline reading. That is the "offline-safe or clearly
 *    explained" half of the deal, and it is the half that has to be honest.
 */
import { MAX_ATTACHMENT_BYTES } from "./attachments";

/** Where a picture is fetched from.
 *
 *  Not the picture's own address, and that is the whole reason this constant exists. The app is a static
 *  export under a policy that names the hosts it may talk to (`connect-src`, scripts/csp-policy.mjs), so a
 *  fetch to whatever host a page keeps its pictures on is refused before it leaves the browser. The one
 *  honest way to get the bytes is a service that fetches them and answers with CORS allowed, and the one
 *  this app uses is listed in lib/preview-hosts.json, next to the reader that fetches the page itself.
 *
 *  What it costs is stated plainly because it is a privacy decision, not a technical detail: the proxy sees
 *  the address of every picture in a clip. It does not see the note, the person, or their other notes, and
 *  the address is one the reader service has already been sent as part of the page. `w=1200` is the width a
 *  note draws at, so the bytes stored are the bytes a screen needs rather than a camera's original. */
export const PICTURE_PROXY = "https://images.weserv.nl/";
export const PICTURE_WIDTH = 1200;

/** The address a picture is fetched from: the proxy, told which picture and how wide. */
export function pictureProxyUrl(url: string): string {
  const withoutScheme = url.replace(/^https?:\/\//i, "");
  return `${PICTURE_PROXY}?url=${encodeURIComponent(withoutScheme)}&w=${PICTURE_WIDTH}`;
}

export type ClipPicture = { alt: string; url: string };

/** How many pictures one clip keeps, and how many bytes they may add together. A long article with a dozen
 *  photographs is the ordinary case; these are the point where a note stops being a note. */
export const CLIP_PICTURE_LIMIT = 24;
export const CLIP_PICTURE_BYTES = 24 * 1024 * 1024;
/** A picture smaller than this is not a picture: it is a tracking pixel or a spacer, and keeping it puts an
 *  invisible byte in the note and a row in the device's file list for nothing. */
export const TRACKING_PIXEL_BYTES = 512;
/** One picture's own budget: the attachment limit, because that is what the rest of the app enforces. */
const PICTURE_MAX_BYTES = MAX_ATTACHMENT_BYTES;

/** The address inside a markdown picture: anything that is not a bracket, or one balanced pair of them.
 *  A Wikipedia image address ends in `…_(photo).jpg`, and a pattern that stops at the first `)` cuts it in
 *  half and asks the wrong host for a file that does not exist. */
const URL_PART = "((?:[^()\\s]|\\([^()\\s]*\\))+)";
const IMAGE = new RegExp(`!\\[([^\\]\\n]*)\\]\\(\\s*${URL_PART}\\s*\\)`, "g");
/** A picture wrapped in a link, which is what a thumbnail in an article usually is. */
const LINKED_IMAGE = new RegExp(`\\[!\\[([^\\]\\n]*)\\]\\(\\s*${URL_PART}\\s*\\)\\]\\(\\s*${URL_PART}\\s*\\)`, "g");

/** Every picture the page carries, in the order the page shows them, with the same picture once.
 *
 *  Relative addresses are resolved against the page, which is the only base a clipped page has: a reader
 *  service hands back `![](/img/hero.jpg)` and it means the page's own host. A `data:` picture is already on
 *  the device in the text itself, so it is left alone - there is nothing to fetch and nothing to store. */
export function picturesIn(markdown: string, pageUrl: string): ClipPicture[] {
  const out: ClipPicture[] = [];
  const seen = new Set<string>();
  const add = (alt: string, raw: string) => {
    const url = resolve(raw, pageUrl);
    if (!url || seen.has(url)) return;
    seen.add(url);
    out.push({ alt: alt.trim(), url });
  };
  for (const match of markdown.matchAll(LINKED_IMAGE)) add(match[1], match[2]);
  for (const match of markdown.matchAll(IMAGE)) add(match[1], match[2]);
  return out;
}

/** An absolute address for a picture, or "" when it is one this app will not fetch. */
function resolve(raw: string, pageUrl: string): string {
  const src = raw.trim();
  if (!src) return "";
  if (/^data:/i.test(src)) return "";
  try {
    const url = new URL(src, pageUrl);
    // Only what a page can carry: an http(s) picture. Anything else (a `javascript:` URL in a hand-written
    // page, a `blob:` that only existed in the tab that made it) cannot be fetched or stored.
    if (url.protocol !== "http:" && url.protocol !== "https:") return "";
    url.hash = "";
    return url.toString();
  } catch {
    return "";
  }
}

export type PictureSave = {
  /** Picture address to the attachment id its bytes are stored under. */
  saved: Map<string, string>;
  /** Pictures that could not be fetched or stored, with the reason a person can read. */
  failed: ClipPicture[];
  /** Pictures that were not kept because the clip had already reached its count or size budget. */
  dropped: number;
};

type SaveOptions = {
  /** For tests and for anything that needs a different transport. */
  fetchImpl?: typeof fetch;
  /** The app's own store (lib/attachments.ts `putFile`), injected so this module can be tested without a
   *  database. */
  putFile: (file: File) => Promise<{ id: string }>;
  limit?: number;
  bytes?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Where a picture is actually fetched from. Defaults to the proxy; a test passes its own. */
  transport?: (url: string) => string;
};

/** Fetch each picture once and keep its bytes on the device.
 *
 *  Sequential on purpose: a clip is one page and a person is waiting for it, and twenty parallel image
 *  requests are how a phone's radio and a site's rate limiter both get upset. Each picture has its own
 *  timeout, so one slow host cannot hold the whole clip. */
export async function savePictures(pictures: ClipPicture[], options: SaveOptions): Promise<PictureSave> {
  const limit = options.limit ?? CLIP_PICTURE_LIMIT;
  const budget = options.bytes ?? CLIP_PICTURE_BYTES;
  const timeoutMs = options.timeoutMs ?? 8000;
  const doFetch = options.fetchImpl ?? (typeof fetch === "function" ? fetch : undefined);
  const saved = new Map<string, string>();
  const failed: ClipPicture[] = [];
  let dropped = 0;
  let spent = 0;

  for (const picture of pictures) {
    if (saved.size >= limit || spent >= budget) { dropped += 1; continue; }
    if (!doFetch) { failed.push(picture); continue; }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const onAbort = () => controller.abort();
    options.signal?.addEventListener("abort", onAbort);
    try {
      const transport = options.transport ?? pictureProxyUrl;
      const res = await doFetch(transport(picture.url), {
        // No credentials and no referrer: this is a public picture on a page the person clipped, not a
        // request about the person reading it.
        credentials: "omit",
        referrerPolicy: "no-referrer",
        signal: controller.signal,
      });
      if (!res.ok) { failed.push(picture); continue; }
      const blob = await res.blob();
      // The bytes rather than the blob itself: a File built from a plain ArrayBuffer is the one shape every
      // environment agrees on, and the bytes are already in memory at this point either way.
      const bytes = await blob.arrayBuffer();
      if (bytes.byteLength < TRACKING_PIXEL_BYTES) continue;
      if (bytes.byteLength > PICTURE_MAX_BYTES || spent + bytes.byteLength > budget) { dropped += 1; continue; }
      const name = nameFor(picture, blob.type);
      const stored = await options.putFile(new File([bytes], name, { type: blob.type || "image/*" }));
      saved.set(picture.url, stored.id);
      spent += bytes.byteLength;
    } catch {
      // A refusal, a CORS failure, an abort, a full disk: the picture is not in the note, and the note says
      // so in one line rather than one broken picture after another.
      failed.push(picture);
    } finally {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    }
  }
  return { saved, failed, dropped };
}

/** The file name a stored picture is listed under. The address's last segment is the readable part; the
 *  extension comes from the type the server sent, because a great many images are served from a path with no
 *  extension at all. */
function nameFor(picture: ClipPicture, type: string): string {
  const extension = /^image\/(png|jpeg|jpg|gif|webp|avif|svg\+xml|bmp)$/i.exec(type)?.[1]?.replace("svg+xml", "svg") ?? "img";
  const segment = (() => {
    try { return decodeURIComponent(new URL(picture.url).pathname.split("/").filter(Boolean).pop() ?? ""); } catch { return ""; }
  })();
  const stem = segment.replace(/\.[a-z0-9]{1,5}$/i, "").replace(/[^\w.-]+/g, "-").slice(0, 60);
  const base = stem || (picture.alt ? picture.alt.replace(/[^\w.-]+/g, "-").slice(0, 60) : "picture");
  return `${base}.${extension}`;
}

/** The markdown with every picture whose bytes were kept pointing at the copy on the device.
 *
 *  A picture that was not kept is left exactly as the page wrote it: the caller decides what happens to it,
 *  and the note's own text (lib/bookmark-note.ts) is where that decision is written down. */
export function rewritePictures(markdown: string, saved: Map<string, string>, pageUrl: string): string {
  const swap = (alt: string, raw: string): string | null => {
    const url = resolve(raw, pageUrl);
    const id = url ? saved.get(url) : undefined;
    return id ? `![${alt.trim()}](attach:${id})` : null;
  };
  let out = markdown.replace(LINKED_IMAGE, (whole, alt: string, src: string) => swap(alt, src) ?? whole);
  out = out.replace(IMAGE, (whole, alt: string, src: string) => swap(alt, src) ?? whole);
  return out;
}
