/** What arrives when something is shared into the app, or when a launcher shortcut opens it.
 *
 *  A share sheet hands its content to a URL, and a static export has no server to receive a POST, so the
 *  manifest's share_target is a GET: the other app opens MindCraft with ?title=&text=&url=, and the app
 *  turns that into a note. The same query string is what an iOS Shortcut opens, which is the honest route
 *  on a platform with no Web Share Target (docs/CAPTURE.md). A launcher shortcut uses the same door with
 *  ?action=new or ?action=search.
 *
 *  Pure on purpose: the shape of an intake is decided here and tested here, and the app only has to act on
 *  what this returns.
 */
import { NOTE_CONTENT_LIMIT } from "./limits";

export type Intake = { kind: "note"; title: string; content: string } | { kind: "action"; action: "new" | "search" };

/** A title is one row in a list. A long paragraph used as a title is unreadable there and in every link
 *  that points at the note, so the first line is cut rather than wrapped. */
const TITLE_LIMIT = 80;

/** What a share may carry. It is the note's own limit (lib/limits.ts), not a second rule: a shared page can
 *  be a whole article, and the app already knows how much a note may hold. Anything past it is dropped, and
 *  docs/CAPTURE.md says so. */

const firstLine = (text: string): string => {
  const line = text.split("\n").find((l) => l.trim() !== "");
  return (line ?? "").trim();
};

const hostOf = (url: string): string => {
  try {
    return new URL(url).host.replace(/^www\./, "");
  } catch {
    return "";
  }
};

/** The title a shared note gets: what the sharing app called it, else the first line of what it sent,
 *  else the site it came from, else a name that says what it is.
 *
 *  Every run of whitespace, newlines included, becomes one space: a title is one row, and a sharing app that
 *  sends "a\nb" must not put a second line into the note's name. */
export function intakeTitle(title: string, text: string, url: string): string {
  const named = (title.trim() || firstLine(text) || hostOf(url) || "Shared note").replace(/\s+/g, " ").trim();
  return named.length > TITLE_LIMIT ? named.slice(0, TITLE_LIMIT).trim() : named;
}

/** The body a shared note gets: what was sent, and the link under it when the link is not already in the
 *  text. A share from a browser sends both, and a note that says the same URL twice looks like a bug.
 *
 *  The result is cut to the note limit (lib/limits.ts). A share of a whole article is a real thing to send,
 *  and a body past the limit would be refused by the note itself rather than stored. */
export function intakeContent(text: string, url: string): string {
  const body = text.replace(/\s+$/, "");
  const link = url.trim();
  const joined = !link || body.includes(link) ? body : body ? `${body}\n\n${link}` : link;
  if (joined.length <= NOTE_CONTENT_LIMIT) return joined;
  // Full: the link is dropped whole rather than cut in half. Half a URL is worse than none, because it looks
  // like a link and leads nowhere, while the text it belonged to is still all there.
  if (body.length > NOTE_CONTENT_LIMIT) return body.slice(0, NOTE_CONTENT_LIMIT);
  if (body.length > 0) return body;
  // Nothing but a link, and that link is longer than a whole note. It is cut here because there is nothing
  // else to keep; a real share never reaches this, and the doc says the link is dropped when it does not fit
  // beside the text, which is the case that happens.
  return link.slice(0, NOTE_CONTENT_LIMIT);
}

/** Reads the intake out of a query string, or null when the page was opened for something else. An
 *  unknown action is not guessed at: the app's own parameters (?debug=1) and anything else the page may
 *  carry must not turn into a note. */
export function readIntake(search: string): Intake | null {
  const query = new URLSearchParams(search);
  const action = query.get("action");
  if (action === "new" || action === "search") return { kind: "action", action };
  const title = query.get("title") ?? "";
  const text = query.get("text") ?? "";
  const url = query.get("url") ?? "";
  if (!title.trim() && !text.trim() && !url.trim()) return null;
  return { kind: "note", title: intakeTitle(title, text, url), content: intakeContent(text, url) };
}
