/** A bookmark's link: what counts as one, what it is called when nobody names it, and how two links are
 *  recognised as the same one.
 *
 *  A bookmark is a note in the Bookmarks folder whose body starts with the URL and carries the page after it
 *  (lib/favourites.ts, lib/bookmark-note.ts), so everything here is about the text that goes into that first
 *  line and the title beside it. The row that shows a bookmark
 *  (components/App.tsx, BookmarkRow) calls `firstLink` here rather than matching the body itself, so what is
 *  saved is exactly what the row reads back.
 */
import { BOOKMARKS_FOLDER, isBookmark } from "./favourites";
import type { Note } from "./notes";

/** The first link in a piece of text. Same shape the row matches, so the row shows what was saved. */
const LINK_IN_TEXT = /https?:\/\/[^\s<>"'`]+/i;
/** A bare host, which is what a person pastes when the browser left the scheme out. */
const BARE_HOST = /^[\w-]+(\.[\w-]+)+([/?#]\S*)?$/;
/** Punctuation that ends a sentence, not a URL. A link pasted from a paragraph arrives with it. */
const TRAILING_PUNCT = /[.,;:!?'"]/;
/** Brackets a link can legitimately end with: a Wikipedia title does. One counts as punctuation only when
 *  there are more closers than openers, so `(https://x.example/wiki/Foo_(bar))` keeps its own paren. */
const CLOSERS: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** The text with sentence punctuation taken off the end. */
export function trimTrailing(text: string): string {
  let out = text;
  for (;;) {
    const last = out.slice(-1);
    if (TRAILING_PUNCT.test(last)) { out = out.slice(0, -1); continue; }
    const opener = CLOSERS[last];
    if (opener && out.split(last).length > out.split(opener).length) { out = out.slice(0, -1); continue; }
    return out;
  }
}

export type NormalizedBookmark =
  | { status: "ok"; url: string; name: string }
  | { status: "refused"; reason: string };

/** The last path segment, readable, or "" when there is none. */
function lastSegment(url: URL): string {
  const parts = url.pathname.split("/").filter(Boolean);
  return parts.length > 0 ? decodeURIComponent(parts[parts.length - 1]).replace(/[-_]+/g, " ").slice(0, 60) : "";
}

/** What a bookmark is called when nobody names it: the site, and the page when the address has one. No
 *  network, no guessing at a page title - this is only ever the fallback, and it is always editable. */
export function bookmarkNameFrom(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "");
    const segment = lastSegment(parsed);
    return segment ? `${host} · ${segment}` : host;
  } catch {
    return url;
  }
}

/** One link out of whatever was pasted: the first one if there are several, `https://` added to a bare
 *  host, and a refusal when neither applies. */
export function normalizeBookmarkUrl(raw: string, name = ""): NormalizedBookmark {
  const text = raw.trim();
  if (!text) return { status: "refused", reason: "A bookmark needs a link." };
  const typed = name.trim();
  const first = text.match(LINK_IN_TEXT)?.[0];
  const found = first ? trimTrailing(first) : undefined;
  let candidate = found;
  if (!candidate) {
    const bare = trimTrailing(text);
    if (!/\s/.test(bare) && BARE_HOST.test(bare)) candidate = `https://${bare}`;
  }
  if (!candidate) {
    return { status: "refused", reason: "That does not look like a link. Paste one that starts with https:// or a domain like example.com." };
  }
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return { status: "refused", reason: "That does not look like a link. Paste one that starts with https:// or a domain like example.com." };
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return { status: "refused", reason: "A bookmark has to be a web link, so it has to start with http:// or https://." };
  }
  return { status: "ok", url: parsed.href, name: typed || bookmarkNameFrom(parsed.href) };
}

/** Two links are the same when they would open the same page: the host in one case, `www.` off, no trailing
 *  slash, and the scheme ignored - an http and an https address for the same page are one bookmark, and the
 *  one that opens is the one already saved. The path and the query are kept exactly: `?page=2` is a different
 *  page. */
export function bookmarkKey(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.replace(/^www\./, "").toLowerCase();
    const path = parsed.pathname.replace(/\/$/, "");
    return `${host}${path}${parsed.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

/** The bookmark that already holds this link, if one does. Trashed ones do not count: a link in the Trash is
 *  not in the list, and refusing to add it would be a dead end. */
export function duplicateBookmark(url: string, notes: Note[]): Note | undefined {
  const key = bookmarkKey(url);
  return notes.find((note) => isBookmark(note) && note.deletedAt === undefined && bookmarkKey(firstLink(note.content) ?? "") === key);
}

/** The first link a note's body holds, or null. */
export function firstLink(content: string): string | null {
  const first = content.match(LINK_IN_TEXT)?.[0];
  return first ? trimTrailing(first) : null;
}

/** Titles a page hands back that are not a name: a 404 page says "Not Found", a wall says "Just a moment".
 *  Naming a bookmark after one of those is worse than the name derived from the address. */
const GENERIC_TITLES = new Set([
  "not found",
  "404",
  "404 not found",
  "page not found",
  "error",
  "error 404",
  "forbidden",
  "access denied",
  "unauthorized",
  "just a moment",
  "just a moment...",
  "attention required",
  "are you a robot",
  "please wait",
  "loading",
  "untitled",
  "home",
]);

/** A page title worth using, or null. Trimmed, capped, and the generic ones refused. */
export function usableTitle(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  const title = raw.replace(/\s+/g, " ").trim();
  if (!title) return null;
  if (GENERIC_TITLES.has(title.toLowerCase())) return null;
  return title.slice(0, 120);
}

export { BOOKMARKS_FOLDER };
