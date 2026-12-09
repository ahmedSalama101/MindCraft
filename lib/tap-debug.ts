/** The temporary tap instrument, and the small decisions it needs. Kept in `lib` so the parts that can be
 *  wrong in a way a person would never notice are covered by tests: the flag that turns it on, and the way an
 *  event is written on the strip. */

/** Whether the page was opened with `?debug=1`, the only way the tap instrument turns on. */
export function debugFlag(search: string): boolean {
  return new URLSearchParams(search).get("debug") === "1";
}

export type TapEvent = { type: string; target: string; prevented: boolean; stopped: boolean };

/** One line of the strip: the event, what it landed on, and whether anything swallowed it. */
export function eventLine(e: TapEvent): string {
  const marks = [e.prevented ? "prevented" : "", e.stopped ? "STOPPED" : ""].filter(Boolean);
  return `${e.type} ${e.target}${marks.length ? " " + marks.join(" ") : ""}`;
}

/** An element as the strip names it: its tag and its first class, which is enough to recognise a block. */
export function targetName(el: { tagName?: string; className?: unknown } | null | undefined): string {
  if (!el) return "null";
  const name = typeof el.className === "string" ? el.className.trim().split(/\s+/)[0] : "";
  return `${(el.tagName || "?").toLowerCase()}${name ? "." + name : ""}`;
}

/** The line that says what phone this is: the part that decides whether any of the rest applies. */
export function deviceLine(size: { width: number; height: number; dpr: number; standalone: boolean; agent: string }): string {
  return `${size.width}x${size.height} dpr${size.dpr} ${size.standalone ? "PWA" : "tab"} ${size.agent.slice(0, 52)}`;
}
