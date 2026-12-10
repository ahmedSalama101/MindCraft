/** The rows the properties bar fills in itself, and the rule for the ones that never get a row.
 *
 *  Ahmed's rule (Dec 2026): the bar shows the basics and what he wrote, and nothing the app keeps for itself.
 *  The basics are the stamps this app already tracks on every note record - when the note was created and
 *  when it was last edited - plus the creator once a note can have one. They are computed here, at display
 *  time, and never written into the note, so opening a note cannot change its text.
 *
 *  A stamp he edits in the panel is written into that note's frontmatter as that key, at that moment and not
 *  before. From then on the note's own value is the one shown, because the key is already in the note and
 *  `basicProperties` leaves it alone: his edit wins, the same rule as the colour. Nothing here ever sweeps
 *  over notes that already exist.
 *
 *  Pure, so the rule is a value a test can check without a note store or a DOM.
 */
import type { Property } from "./frontmatter";

/** The two stamps the app maintains, in the order the bar shows them. */
export const STAMP_KEYS = ["created", "updated"] as const;
export type StampKey = (typeof STAMP_KEYS)[number];

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const pad = (n: number) => String(n).padStart(2, "0");

/** A stamp as a person reads it, in their own time zone: "11 Dec 2026 00:09".
 *
 *  No comma, deliberately: the note's own frontmatter reads a comma as a list separator, so a value written
 *  back with one in it would come apart into two values when the note was read again. */
export function formatStamp(ms: number): string {
  const d = new Date(ms);
  if (!Number.isFinite(ms) || Number.isNaN(d.getTime())) return "";
  return `${d.getDate()} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** What the app knows about the note it is drawing.
 *
 *  `author` is filled in when a note can be written by the AI, which is the only case where the answer is not
 *  simply him. Until then it is absent and no creator row is drawn: an "unknown" row on every note that
 *  already exists is noise, and inventing a creator for them would be worse. */
export type Basics = { created: number; updated: number; author?: string };

/** The rows the app fills in, skipping any key the note already holds: a value he wrote is his, and it wins
 *  over the one the app would have computed. */
export function basicProperties(basics: Basics, takenOver: readonly string[]): Property[] {
  const has = new Set(takenOver.map((key) => key.toLowerCase()));
  const rows: Property[] = [];
  const created = formatStamp(basics.created);
  if (created && !has.has("created")) rows.push({ key: "created", values: [created] });
  const updated = formatStamp(basics.updated);
  if (updated && !has.has("updated")) rows.push({ key: "updated", values: [updated] });
  const author = basics.author?.trim();
  if (author && !has.has("author")) rows.push({ key: "author", values: [author] });
  return rows;
}
