/** Merging one tab's notebook into what is on the device, note by note.
 *
 *  THE BUG THIS CLOSES. Every save wrote the whole space record from the memory of the tab that saved. A tab
 *  that was opened before another tab wrote a note therefore wrote a record without that note, and the note
 *  was gone, with no error and nothing on screen to say so.
 *
 *  THE RULE. Three versions of the notebook meet in one transaction: `base` is what this tab last read from
 *  the device or committed to it, `tab` is what this tab wants to write, `device` is what is there now. A
 *  note is decided by who changed it since `base`:
 *
 *    - only this tab changed it (edited, added, or deleted)  -> this tab's version stands
 *    - only the device changed it (another tab)              -> the device's version stands
 *    - neither                                               -> the device's version (same thing)
 *    - both changed it, and they now agree                   -> that version
 *    - both edited it                                        -> the DEVICE copy stays in place and this tab's
 *                                                               text is kept as a second note, named so a
 *                                                               person can see it: nothing is written over
 *                                                               the other tab's text, and nothing is lost
 *    - this tab deleted it, the device edited it             -> the device copy stays, and a conflict is
 *                                                               reported
 *    - this tab edited it, the device deleted it             -> this tab's version is kept, and a conflict
 *                                                               is reported
 *
 *  Nothing in this file ever drops text. The worst outcome of any case is a duplicate a person can delete.
 *
 *  Folders are a set: this tab's additions and removals since `base` are applied to the device's list.
 *
 *  This is pure and has no storage in it, so the whole rule can be tested without a database. */
import type { Note } from "./notes";

export type Notebook = { notes: Note[]; folders: string[] };

export type MergeConflict = {
  kind: "both-edited" | "deleted-here-edited-elsewhere" | "edited-here-deleted-elsewhere";
  /** The note that was in dispute. */
  id: string;
  title: string;
  /** For `both-edited`: the note that holds this tab's text. */
  copyId?: string;
};

export type MergeResult = { notes: Note[]; folders: string[]; conflicts: MergeConflict[] };

/** Field-by-field equality for one note. Strings compare by content, so a 2 MB note that did not change is
 *  cheap to recognise. */
export function sameNote(a: Note, b: Note): boolean {
  if (a === b) return true;
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const key of keys) {
    const x = (a as Record<string, unknown>)[key];
    const y = (b as Record<string, unknown>)[key];
    if (x === y) continue;
    if (typeof x === "object" && typeof y === "object" && x !== null && y !== null && JSON.stringify(x) === JSON.stringify(y)) continue;
    return false;
  }
  return true;
}

const byId = (notes: Note[]) => new Map(notes.map((note) => [note.id, note] as const));

/** The note that holds this tab's text when two tabs edited the same note. Its id depends only on the note
 *  and the text, so a save that is retried finds its own copy and does not make a second one. */
export function conflictCopy(note: Note): Note {
  const { favouritedAt: _favourite, importedFrom: _from, importedHash: _hash, importedLength: _length, ...rest } = note;
  void _favourite; void _from; void _hash; void _length;
  return { ...rest, id: `${note.id.slice(0, 18)}c${note.updated.toString(36).slice(-10)}`, title: `${note.title} (conflict from another tab)` };
}

export function mergeNotebooks(base: Notebook, tab: Notebook, device: Notebook): MergeResult {
  const baseBy = byId(base.notes);
  const tabBy = byId(tab.notes);
  const deviceBy = byId(device.notes);
  const conflicts: MergeConflict[] = [];
  const out = new Map<string, Note>();
  const copies: Note[] = [];

  const decide = (id: string) => {
    const b = baseBy.get(id);
    const t = tabBy.get(id);
    const d = deviceBy.get(id);
    const tabChanged = t ? !b || !sameNote(t, b) : b !== undefined;
    const deviceChanged = d ? !b || !sameNote(d, b) : b !== undefined;

    if (!tabChanged) { if (d) out.set(id, d); return; }
    if (!deviceChanged) { if (t) out.set(id, t); return; }
    // Both moved since the base.
    if (t && d) {
      if (sameNote(t, d)) { out.set(id, t); return; }
      out.set(id, d);
      const copy = conflictCopy(t);
      if (!deviceBy.has(copy.id)) copies.push(copy);
      conflicts.push({ kind: "both-edited", id, title: t.title, copyId: copy.id });
      return;
    }
    if (!t && d) {
      out.set(id, d);
      conflicts.push({ kind: "deleted-here-edited-elsewhere", id, title: d.title });
      return;
    }
    if (t && !d) {
      out.set(id, t);
      conflicts.push({ kind: "edited-here-deleted-elsewhere", id, title: t.title });
      return;
    }
    // Both removed it: it stays removed.
  };

  const seen = new Set<string>();
  // This tab's order first, so the list a person is looking at does not reshuffle under them.
  for (const note of tab.notes) { if (!seen.has(note.id)) { seen.add(note.id); decide(note.id); } }
  for (const note of device.notes) { if (!seen.has(note.id)) { seen.add(note.id); decide(note.id); } }
  for (const note of base.notes) { if (!seen.has(note.id)) { seen.add(note.id); decide(note.id); } }

  const notes: Note[] = [];
  for (const id of seen) { const note = out.get(id); if (note) notes.push(note); }
  for (const copy of copies) if (!notes.some((note) => note.id === copy.id)) notes.push(copy);

  // Folders as a set: the device's list, plus what this tab added, minus what this tab removed.
  const added = tab.folders.filter((f) => !base.folders.includes(f));
  const removed = base.folders.filter((f) => !tab.folders.includes(f));
  const folders = [...device.folders, ...added.filter((f) => !device.folders.includes(f))].filter((f) => !removed.includes(f));
  return { notes, folders, conflicts };
}

/** What a tab does with a committed merge. The tab kept typing while the write was in flight, so the merge
 *  cannot simply replace its notes: a note this tab changed since it sent them keeps this tab's version (the
 *  next save will merge it), and everything else takes the committed one.
 *
 *    current  the notes on screen now
 *    sent     the notes this tab handed to the write
 *    merged   what the write committed */
export function reconcile(current: Note[], sent: Note[], merged: Note[]): Note[] {
  const currentBy = byId(current);
  const sentBy = byId(sent);
  const mergedBy = byId(merged);
  const out: Note[] = [];
  for (const note of current) {
    const wasSent = sentBy.get(note.id);
    const userMoved = !wasSent || !sameNote(note, wasSent);
    const m = mergedBy.get(note.id);
    if (userMoved) {
      out.push(note);
      // The write committed a different version of this note than the one this tab sent (another tab's text
      // won, or was merged in), and the person has typed on since. The next save would take the typing for
      // an edit made on top of the committed text and write over it. So the committed text is kept as a
      // note of its own, named so it can be seen, and the typing goes on in the note it was in. Nothing is
      // lost; the worst case is a copy to delete.
      if (wasSent && m && !sameNote(m, wasSent) && !sameNote(m, note)) {
        const keep = conflictCopy(m);
        if (!currentBy.has(keep.id) && !out.some((n) => n.id === keep.id)) out.push(keep);
      }
      continue;
    }
    if (m) out.push(m);
    // else: the commit dropped a note this tab had not touched since sending it, because another tab removed it
  }
  for (const note of merged) {
    if (currentBy.has(note.id)) continue;
    // Not on screen. If this tab sent it, the person deleted it while the write was in flight: it stays deleted
    // here, and the next save carries that. Otherwise it came from another tab, or it is a conflict copy.
    if (!sentBy.has(note.id)) out.push(note);
  }
  return out;
}
