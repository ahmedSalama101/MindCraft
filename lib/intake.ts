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
export type Intake = { kind: "note"; title: string; content: string } | { kind: "action"; action: "new" | "search" };

/** A title is one row in a list. A long paragraph used as a title is unreadable there and in every link
 *  that points at the note, so the first line is cut rather than wrapped. */
const TITLE_LIMIT = 80;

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
 *  else the site it came from, else a name that says what it is. */
export function intakeTitle(title: string, text: string, url: string): string {
  const named = title.trim() || firstLine(text) || hostOf(url) || "Shared note";
  return named.length > TITLE_LIMIT ? named.slice(0, TITLE_LIMIT).trim() : named;
}

/** The body a shared note gets: what was sent, and the link under it when the link is not already in the
 *  text. A share from a browser sends both, and a note that says the same URL twice looks like a bug. */
export function intakeContent(text: string, url: string): string {
  const body = text.replace(/\s+$/, "");
  const link = url.trim();
  if (!link) return body;
  if (body.includes(link)) return body;
  return body ? `${body}\n\n${link}` : link;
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
