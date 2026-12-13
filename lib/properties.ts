/** The types a property can have, and the YAML each one is written as.
 *
 *  Obsidian's list, read from its own documentation (help.obsidian.md/properties, Dec 2026): text, list,
 *  number, checkbox, date, date & time, and tags. Tags is a type only the `tags` property can have, and the
 *  default properties are `tags`, `aliases` and `cssclasses`, all of them lists.
 *
 *  A type is not stored in the note. Obsidian keeps types per property name across the vault, in its own
 *  settings; a plain markdown file has nowhere to put them. So the type is inferred from the value, with the
 *  three default names pinned, and a type the person picks in the panel is remembered in this app's own
 *  settings for that name - never written into the note. A file edited elsewhere therefore still reads
 *  correctly, which is the whole point of keeping the note plain.
 *
 *  Pure, so every rule here is a value a test can check without a DOM or a note.
 */
import { parseFrontmatter, parseProperties, type Property } from "./frontmatter";
import { cachedRegExp } from "./regex-cache";

export type PropertyType = "text" | "list" | "number" | "checkbox" | "date" | "datetime" | "tags";

/** The order the type menu offers them in, and the words it shows. */
export const PROPERTY_TYPES: { type: PropertyType; label: string }[] = [
  { type: "text", label: "Text" },
  { type: "number", label: "Number" },
  { type: "checkbox", label: "Checkbox" },
  { type: "date", label: "Date" },
  { type: "datetime", label: "Date & time" },
  { type: "list", label: "List" },
];

/** The names Obsidian gives a type of their own, so a note that came from Obsidian keeps them. */
const DEFAULT_LISTS = new Set(["aliases", "alias", "cssclasses", "cssclass"]);

export type Field = {
  key: string;
  type: PropertyType;
  /** What the value is made of. One entry for a scalar, many for a list, none for an empty value. */
  values: string[];
  /** Set only on a row the app fills in itself (created, last edited, creator): the value is not in the note
   *  yet, so there is nothing to remove and no type to pick until he edits one and it becomes a real row. */
  origin?: "app";
};

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DATETIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/;
const NUMBER = /^-?\d+(\.\d+)?$/;

/** The type a value looks like, when nobody has said otherwise. */
/** The types a person chose, by property name, remembered on this device.
 *
 *  A plain markdown file has nowhere to keep a type, and Obsidian keeps them per vault for the same reason.
 *  It is a store read through `useSyncExternalStore` rather than component state set from an effect: the
 *  note then renders once with the types it has instead of twice, and a type chosen in one place reaches
 *  every reader of it. The snapshot is cached by the stored string, because `useSyncExternalStore` compares
 *  snapshots by identity and a fresh object on every read would re-render forever.
 */
const TYPES_KEY = "mindcraft:property-types";
const NO_TYPES: Record<string, PropertyType> = {};
let typesCache: { raw: string | null; value: Record<string, PropertyType> } | null = null;
const typeListeners = new Set<() => void>();

export function readPropertyTypes(): Record<string, PropertyType> {
  let raw: string | null = null;
  try { raw = window.localStorage.getItem(TYPES_KEY); } catch { /* a blocked store reads as none */ }
  if (!typesCache || typesCache.raw !== raw) {
    let value = NO_TYPES;
    if (raw) {
      try { value = JSON.parse(raw) as Record<string, PropertyType>; } catch { /* a broken record reads as none */ }
    }
    typesCache = { raw, value };
  }
  return typesCache.value;
}

export function subscribePropertyTypes(listener: () => void): () => void {
  typeListeners.add(listener);
  return () => { typeListeners.delete(listener); };
}

/** The server has no store, and neither has the first client render: both read as no chosen types. */
export function readPropertyTypesOnServer(): Record<string, PropertyType> {
  return NO_TYPES;
}

export function writePropertyType(key: string, type: PropertyType): void {
  const next = { ...readPropertyTypes(), [key]: type };
  try { window.localStorage.setItem(TYPES_KEY, JSON.stringify(next)); } catch { /* see above */ }
  for (const listener of typeListeners) listener();
}

export function inferType(key: string, values: readonly string[], list: boolean): PropertyType {
  const name = key.trim().toLowerCase();
  // The tags property is the one name Obsidian reserves for its own type, and the three default list names
  // are lists whatever they hold: an alias list of one name is still a list.
  if (name === "tags" || name === "tag") return "tags";
  if (DEFAULT_LISTS.has(name)) return "list";
  if (list || values.length > 1) return "list";
  const v = (values[0] ?? "").trim();
  if (v === "true" || v === "false") return "checkbox";
  if (DATE.test(v)) return "date";
  if (DATETIME.test(v)) return "datetime";
  if (NUMBER.test(v)) return "number";
  return "text";
}

/** The note's fields, with the type each one reads as. A remembered type wins over the inference: a person
 *  who says "this is text" means it, even when the text happens to look like a number. */
export function fieldsOf(content: string, remembered: Readonly<Record<string, PropertyType>> = {}): Field[] {
  const fm = parseFrontmatter(content);
  if (!fm) return [];
  const lines = fm.raw.split("\n").slice(1, -2); // drop the two delimiters and the trailing empty line
  return fm.properties.map((p) => {
    const list = isBlockList(lines, p.key) || (p.values.length > 1);
    const type = remembered[p.key] ?? inferType(p.key, p.values, list);
    return { key: p.key, type, values: p.values };
  });
}

/** Whether the key's own line was an inline list or a block list of `- item` lines, which `Property.values`
 *  alone cannot say for a one-item list. */
function isBlockList(lines: readonly string[], key: string): boolean {
  const at = lines.findIndex((line) => cachedRegExp(`^${escapeRe(key)}:`).test(line));
  if (at < 0) return false;
  const own = lines[at].slice(key.length + 1).trim();
  if (own.startsWith("[") && own.endsWith("]")) return true;
  const next = lines[at + 1] ?? "";
  return /^[ \t]+-[ \t]+/.test(next);
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** A value as YAML, quoted only when it has to be: a value that starts a link, carries `: ` or ` #`, begins
 *  or ends with space, or would read as a number or a boolean has to be quoted or the next reader gets a
 *  different value than the one that was typed. */
export function yamlValue(value: string): string {
  const v = value.trim();
  if (!v) return "";
  const needs =
    /^[[{*&!|>%@`"']/.test(v) ||
    /: |\s#/.test(v) ||
    /^[-?:]/.test(v) ||
    v !== value ||
    NUMBER.test(v) ||
    v === "true" || v === "false" || v === "null" || v === "~" ||
    DATE.test(v) || DATETIME.test(v);
  if (!needs) return v;
  return `"${v.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

/** One property as the lines it is written as, in the note's own YAML. */
export function propertyLines(field: Field): string[] {
  const { key, type, values } = field;
  if (type === "checkbox") {
    const v = (values[0] ?? "").trim();
    // An empty checkbox is how Obsidian writes "not set", which is different from false.
    return [v === "true" || v === "false" ? `${key}: ${v}` : `${key}:`];
  }
  if (type === "list" || type === "tags") {
    if (!values.length) return [`${key}:`];
    return [`${key}:`, ...values.map((v) => `  - ${yamlValue(v)}`)];
  }
  const raw = (values[0] ?? "").trim();
  // A number, a date or a date and time is written bare: quoting it would turn it into text for the next
  // reader, which is the opposite of what the type says. Text is quoted when it has to be.
  const bare = type === "number" || type === "date" || type === "datetime";
  const value = bare ? raw : yamlValue(raw);
  return [`${key}: ${value}`.trimEnd()];
}

/** Where a key's lines are in a block's lines: its own line and any list items or continuation lines under
 *  it. `null` when the key is not there. */
function spanOf(lines: readonly string[], key: string): { from: number; to: number } | null {
  // One pattern per key, asked for on every render of the note's properties.
  const re = cachedRegExp(`^${escapeRe(key)}:[ \t]*(.*)$`);
  const from = lines.findIndex((line) => re.test(line));
  if (from < 0) return null;
  const own = re.exec(lines[from])?.[1] ?? "";
  let to = from + 1;
  // An inline list is all on the key's line; a block list runs until a line that is not an item.
  if (!(own.trim().startsWith("[") && own.trim().endsWith("]"))) {
    while (to < lines.length && /^[ \t]+(-[ \t]+|.*$)/.test(lines[to]) && lines[to].trim() !== "") to += 1;
  }
  return { from, to };
}

/** The note with one property set: its lines replaced in place, or appended when the name is new.
 *
 *  Written line by line rather than by re-serialising the whole block, because the block can hold YAML this
 *  app does not model - a nested map, a comment, an anchor - and rewriting the block from what was parsed
 *  would delete it. Everything the person did not touch stays exactly as it was, which is what "the note is a
 *  plain markdown file" has to mean in practice.
 */
export function setField(content: string, field: Field): string {
  const fm = parseFrontmatter(content);
  if (!fm) {
    // No block yet: one is created at the very top, which is the only place Obsidian reads it from.
    return `---\n${propertyLines(field).join("\n")}\n---\n${content}`;
  }
  const lines = fm.raw.split("\n");
  // lines[0] is the opening delimiter and the last two are the closing one and the empty tail.
  const block = lines.slice(1, -2);
  const span = spanOf(block, field.key);
  const next = span
    ? [...block.slice(0, span.from), ...propertyLines(field), ...block.slice(span.to)]
    : [...block, ...propertyLines(field)];
  return `---\n${next.join("\n")}\n---\n${fm.body}`;
}

/** The note with one property gone. A block left with nothing in it goes too, so a note that loses its last
 *  property is a note with no empty `---` pair sitting at the top of it. */
export function removeField(content: string, key: string): string {
  const fm = parseFrontmatter(content);
  if (!fm) return content;
  const lines = fm.raw.split("\n");
  const block = lines.slice(1, -2);
  const span = spanOf(block, key);
  if (!span) return content;
  const next = [...block.slice(0, span.from), ...block.slice(span.to)];
  if (!next.some((line) => line.trim())) return fm.body;
  return `---\n${next.join("\n")}\n---\n${fm.body}`;
}

/** Whether a block that is there can be read at all: a `---` that opens and never closes is a horizontal
 *  rule, and a block whose lines are not key/value pairs is text this app cannot show as properties. The
 *  panel uses this to say so rather than to pretend the note has none. */
export function frontmatterState(content: string): "none" | "ok" | "unreadable" {
  if (!/^---[ \t]*\r?\n/.test(content)) return "none";
  const fm = parseFrontmatter(content);
  if (!fm) return "unreadable";
  const lines = fm.raw.split("\n").slice(1, -2).filter((line) => line.trim());
  if (!lines.length) return "ok";
  return parseProperties(lines).length ? "ok" : "unreadable";
}
