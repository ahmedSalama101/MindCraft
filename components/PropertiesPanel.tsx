"use client";
/** The note's panel: its properties, and its headings beside them.
 *
 *  Obsidian's properties panel, on the data this app already had. The values live in the note's own
 *  frontmatter (lib/frontmatter.ts), so the note stays a plain markdown file and a backup, a sync or the
 *  editor's undo all carry them; the panel is a second view of that text, never a second copy of it.
 *
 *  Two tabs, because the outline was already here and nobody should lose it to gain this: Properties is what
 *  the note is about, Outline is where it goes.
 *
 *  Values commit when the field is left or Enter is pressed, not on every character: each commit rewrites the
 *  note, and rewriting the file on every keystroke of a property value would put a version in the undo history
 *  per letter. A checkbox has no such problem and toggles at once.
 */
import { useRef, useState } from "react";
import type { Heading } from "@/lib/headings";
import { PROPERTY_TYPES, fieldsOf, type Field, type PropertyType } from "@/lib/properties";
import { frontmatterGaps } from "@/lib/frontmatter";
import { isColourKey } from "@/lib/note-colour";
import { basicProperties } from "@/lib/property-basics";

export type PanelTab = "properties" | "outline";

export type Props = {
  content: string;
  headings: Heading[];
  tab: PanelTab;
  onTab: (tab: PanelTab) => void;
  onClose: () => void;
  /** Write one property into the note. The panel never holds a value of its own. */
  onSetField: (field: Field) => void;
  onRemoveField: (key: string) => void;
  /** A type the person picked for this name, remembered by the app rather than written into the note. */
  types: Readonly<Record<string, PropertyType>>;
  /** The stamps the app keeps for this note, shown above his own properties and edited like them. */
  basics?: { created: number; updated: number };
  onType: (key: string, type: PropertyType) => void;
  /** Jump to a heading. `occurrence` says which of the headings that read alike this row is, so two sections
   *  with the same name are two places rather than one. */
  onJump: (heading: Heading, occurrence: number) => void;
  /** The heading the caret is under, so the outline can show where the person is. */
  currentOffset?: number | null;
};

const ROW = "flex items-center gap-2 border-b border-line/60 py-1.5 last:border-0";
const NAME = "w-24 shrink-0 truncate text-xs text-dim";
const INPUT = "min-w-0 flex-1 rounded-md bg-line/60 px-2 py-1 text-sm text-ink outline-none focus:ring-1 focus:ring-accent";
const ICONBTN = "shrink-0 rounded-md px-1.5 py-1 text-xs text-dim hover:text-ink";

/** A list as one line of text: the items are what a comma separates, which is how a person types a list of
 *  tags. A value that has to contain a comma can be quoted, the way it would be in the YAML itself. */
function splitList(raw: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote: string | null = null;
  for (const ch of raw) {
    if (quote) { if (ch === quote) quote = null; else cur += ch; continue; }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === ",") { if (cur.trim()) out.push(cur.trim()); cur = ""; continue; }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

function ValueEditor({ field, onCommit }: { field: Field; onCommit: (values: string[]) => void }) {
  // The draft is seeded from the note. A value that changes underneath - the note was edited elsewhere, or the
  // type changed the shape of it - arrives as a new component rather than as state written during render: the
  // caller keys this editor on the value.
  const [draft, setDraft] = useState(field.values.join(", "));

  const commit = (raw: string) => {
    const values = field.type === "list" || field.type === "tags" ? splitList(raw) : raw.trim() ? [raw.trim()] : [];
    if (values.join("\u0000") !== field.values.join("\u0000")) onCommit(values);
  };

  if (field.type === "checkbox") {
    const checked = field.values[0] === "true";
    return (
      <label className="flex min-w-0 flex-1 items-center gap-2 text-sm text-ink">
        <input
          type="checkbox"
          checked={checked}
          aria-label={`${field.key}, checkbox`}
          onChange={(e) => onCommit([e.target.checked ? "true" : "false"])}
          className="size-4 accent-[rgb(var(--accent))]"
        />
        <span className="text-xs text-dim">{checked ? "true" : "false"}</span>
      </label>
    );
  }

  const input =
    field.type === "date" ? (
      <input type="date" aria-label={`${field.key}, date`} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(draft); } }} className={INPUT} />
    ) : field.type === "datetime" ? (
      <input type="datetime-local" aria-label={`${field.key}, date and time`} value={draft.replace(/:\d{2}$/, "")} onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(draft); } }} className={INPUT} />
    ) : field.type === "number" ? (
      <input type="number" inputMode="decimal" aria-label={`${field.key}, number`} value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => commit(draft)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(draft); } }} className={INPUT} />
    ) : (
      <input
        type="text"
        aria-label={field.type === "tags" ? `${field.key}, tags` : `${field.key}, ${field.type}`}
        value={draft}
        placeholder={field.type === "list" || field.type === "tags" ? "one, two, three" : ""}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={() => commit(draft)}
        onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); commit(draft); } }}
        className={INPUT}
      />
    );
  return <div className="flex min-w-0 flex-1">{input}</div>;
}

function TypeMenu({ field, onType }: { field: Field; onType: (type: PropertyType) => void }) {
  const [open, setOpen] = useState(false);
  const label = field.type === "tags" ? "Tags" : PROPERTY_TYPES.find((t) => t.type === field.type)?.label ?? "Text";
  return (
    <div className="relative shrink-0">
      <button
        onClick={() => setOpen((o) => !o)}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label={`Type of ${field.key}: ${label}`}
        className="rounded-md px-1.5 py-1 text-xs text-dim hover:text-ink"
      >{label}</button>
      {open && (
        <div role="menu" aria-label={`Type of ${field.key}`} className="absolute end-0 top-full z-30 w-36 rounded-xl border border-line bg-panel p-1 shadow-[var(--shadow-island)]">
          {(field.type === "tags" ? PROPERTY_TYPES : PROPERTY_TYPES).map((t) => (
            <button
              key={t.type}
              role="menuitemradio"
              aria-checked={t.type === field.type}
              onClick={() => { setOpen(false); onType(t.type); }}
              className={`block w-full rounded-md px-2 py-1.5 text-start text-sm ${t.type === field.type ? "bg-line text-ink" : "text-dim"}`}
            >{t.label}</button>
          ))}
          {/* `tags` is a type only the tags property can have, so it is offered only there - which is the rule
              Obsidian documents, and the reason it is not in the list above. */}
          {field.key.toLowerCase() === "tags" && (
            <button role="menuitemradio" aria-checked={field.type === "tags"} onClick={() => { setOpen(false); onType("tags"); }} className={`block w-full rounded-md px-2 py-1.5 text-start text-sm ${field.type === "tags" ? "bg-line text-ink" : "text-dim"}`}>Tags</button>
          )}
        </div>
      )}
    </div>
  );
}

export default function PropertiesPanel({ content, headings, tab, onTab, onClose, onSetField, onRemoveField, types, onType, onJump, currentOffset, basics }: Props) {
  // The colour is a palette on the row and on the note's tab, not a value to type here, so it is left out of
  // the panel even though it lives in the same block.
  const own = fieldsOf(content, types).filter((f) => !isColourKey(f.key));
  // The stamps the app keeps itself, first and filled in from the note record rather than from its text. They
  // are rows like any other and he can edit them; the moment he does, the value is written into the note's
  // frontmatter and from then on the note's own value is the one shown (see lib/property-basics.ts).
  const app: Field[] = basics
    ? basicProperties(basics, own.map((f) => f.key)).map((p) => ({ key: p.key, type: "text" as PropertyType, values: p.values, origin: "app" as const }))
    : [];
  const fields: Field[] = [...app, ...own];
  // What the block holds that no row here can show. A person who wrote a property and cannot see it is told
  // which of the two things happened - a line this panel does not model, or a block that never closes - in
  // words, because an empty panel next to a note that visibly starts with `---` reads as the app losing data.
  const gaps = frontmatterGaps(content);
  const [newName, setNewName] = useState("");
  const [newType, setNewType] = useState<PropertyType>("text");
  const panelRef = useRef<HTMLDivElement>(null);

  // Escape closes the panel, the way Escape closes every other thing this app opens. It is on the panel
  // itself rather than on the window so a key pressed in the note still belongs to the note.
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); onClose(); }
  };

  const add = () => {
    const key = newName.trim();
    if (!key) return;
    const existing = fields.find((f) => f.key.toLowerCase() === key.toLowerCase());
    if (existing) { onType(existing.key, newType); setNewName(""); return; }
    onSetField({ key, type: newType, values: [] });
    setNewName("");
  };

  // The heading the caret is in, so the outline marks where the person is instead of only listing places.
  const current = currentOffset == null ? -1 : headings.reduce((best, h, i) => (h.offset <= currentOffset ? i : best), -1);

  return (
    <div ref={panelRef} onKeyDown={onKeyDown} className="max-h-56 overflow-auto border-b border-line bg-panel px-3 py-1.5 text-sm">
      <div className="mb-1 flex items-center gap-1">
        <button onClick={() => onTab("properties")} aria-pressed={tab === "properties"} className={`rounded-md px-2 py-1 text-xs uppercase tracking-wide ${tab === "properties" ? "text-ink" : "text-dim"}`}>Properties</button>
        <button onClick={() => onTab("outline")} aria-pressed={tab === "outline"} className={`rounded-md px-2 py-1 text-xs uppercase tracking-wide ${tab === "outline" ? "text-ink" : "text-dim"}`}>Outline</button>
        <button onClick={onClose} aria-label="Close the note panel" className={`${ICONBTN} ms-auto`}>✕</button>
      </div>

      {tab === "properties" ? (
        <div role="list" aria-label="Properties">
          {gaps.unclosed && (
            <div role="note" className="py-1 text-xs text-dim">
              This note starts with <span className="font-mono">---</span> but the block never closes, so the whole note is read as text. A line of <span className="font-mono">---</span> after the properties makes them properties.
            </div>
          )}
          {gaps.unreadable > 0 && (
            <div role="note" className="py-1 text-xs text-dim" dir="auto">
              {gaps.unreadable === 1
                ? "1 line in the frontmatter is not a property this panel can read"
                : `${gaps.unreadable} lines in the frontmatter are not properties this panel can read`}
              {gaps.sample ? <>, starting with <span className="font-mono">{gaps.sample}</span></> : null}. They are kept exactly as written in the note.
            </div>
          )}
          {fields.length === 0 && gaps.unreadable === 0 && !gaps.unclosed && (
            <div className="py-1 text-xs text-dim">No properties yet. Add one below; it is written into the note as frontmatter, so the file stays plain markdown.</div>
          )}
          {fields.map((field, i) => (
            // Keyed by place, not by name: YAML says a name appears once, and a note that breaks that must
            // still draw every row it has rather than two rows fighting for one key.
            <div key={`${field.key} ${i}`} role="listitem" className={ROW}>
              <span className={NAME} title={field.key} dir="auto">{field.key}</span>
              <ValueEditor key={`${field.key} ${field.values.join("\u0000")}`} field={field} onCommit={(values) => onSetField({ ...field, values })} />
              {field.origin === "app" ? (
                // A stamp the app keeps has no type to pick yet: it is not in the note. Editing it writes it
                // there, and from then on it is an ordinary row with a type and a remove button.
                <span className={`${ICONBTN} invisible`} aria-hidden>✕</span>
              ) : (
                <TypeMenu field={field} onType={(type) => onType(field.key, type)} />
              )}
              {field.origin === "app" ? (
                <span className={`${ICONBTN} invisible`} aria-hidden>✕</span>
              ) : (
                <button onClick={() => onRemoveField(field.key)} aria-label={`Remove ${field.key}`} className={ICONBTN}>✕</button>
              )}
            </div>
          ))}
          <div className={`${ROW} pt-2`}>
            <input
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
              placeholder="Add a property"
              aria-label="New property name"
              className={`${INPUT} w-24`}
            />
            <select value={newType} onChange={(e) => setNewType(e.target.value as PropertyType)} aria-label="Type of the new property" className="shrink-0 rounded-md bg-line/60 px-1.5 py-1 text-xs text-dim">
              {PROPERTY_TYPES.map((t) => <option key={t.type} value={t.type}>{t.label}</option>)}
            </select>
            <button onClick={add} className="shrink-0 rounded-md bg-line px-2 py-1 text-xs text-accent">Add</button>
          </div>
        </div>
      ) : (
        <div role="list" aria-label="Outline">
          {headings.length === 0 && <div className="py-1 text-xs text-dim">No headings yet. Start a line with # to add one.</div>}
          {headings.map((h, i) => (
            <button
              key={`${h.offset}-${i}`}
              role="listitem"
              onClick={() => onJump(h, headings.slice(0, i).filter((p) => p.level === h.level && p.text === h.text).length)}
              aria-current={i === current ? "location" : undefined}
              className={`flex w-full items-center gap-2 rounded-md py-1 text-start active:bg-line ${i === current ? "text-accent" : "text-ink"}`}
              style={{ paddingInlineStart: (h.level - 1) * 12 }}
              dir="auto"
            >
              {/* The level is a mark, not just an indent: five levels of indentation at this width all look
                  like the same line, which is what made the old outline read as body text. */}
              <span className="shrink-0 font-mono text-[10px] text-dim">H{h.level}</span>
              <span className="min-w-0 flex-1 truncate">{h.text}</span>
              {i === current && <span className="shrink-0 text-[10px] text-dim">here</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
