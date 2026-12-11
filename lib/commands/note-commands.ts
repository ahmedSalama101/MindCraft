import type { Note } from "@/lib/notes";
import { norm, uniqueTitle } from "@/lib/notes";
import { isTrashed, restoreNote as restoreTrashed, softDelete } from "@/lib/trash";
import { isFavourite } from "@/lib/favourites";
import { findAll } from "@/lib/editor/find";
import { replaceAll as replaceAllText, replaceMatch as replaceMatchText } from "@/lib/editor/replace";
import { regexMatches, replaceRegexMatchAt, replaceWithRegex } from "@/lib/editor/regex";
import { changedIds } from "./diff";
import { peekVault } from "@/lib/vault-stage";
import type { Args, CommandCall, CommandDef, NotesState } from "./types";

/** The commands for the user actions that exist on main today, minus the four that PR #23 rewrites
 *  (trash, version restore, import, erase). Those are registered with the shapes #23 lands, not before,
 *  so nobody writes them twice.
 *
 *  Every command is pure. An id and a timestamp arrive in the arguments instead of being read from
 *  `crypto` or `Date`, so a test can run the same call twice and compare bytes.
 */

export type NoteCommandDeps = {
  /** The one link module's rename function. This layer owns no link parsing on purpose: today the
   *  caller injects the `LINK_RE` rewrite from lib/notes, and after #26 it injects `renameLinks` from
   *  lib/links. Either way this file does not have to change, and the editor, the renderer and the
   *  backlinks cannot drift apart because there is still only one parser. */
  renameLinks: (content: string, oldTitle: string, newTitle: string) => string;

  /** Which notes a title may collide with. Optional, and defaulting to "all of them", so a caller that
   *  does not know about the trash is unchanged. The app passes the trash's own definition, so there is
   *  one answer to "is this note gone" and it lives in lib/notes, where `activeNotes` already reads it. */
  isLive?: (note: Note) => boolean;
};

/** Argument reads. The registry has already checked presence and type before any command runs, so
 *  these casts cannot be wrong at runtime; they exist because the registry's arguments are a plain
 *  record. This is the one looseness in the design, and it is confined to these four lines. */
const str = (a: Args, k: string) => a[k] as string;
const num = (a: Args, k: string) => a[k] as number;
const optStr = (a: Args, k: string) => a[k] as string | undefined;
const optNum = (a: Args, k: string) => a[k] as number | undefined;
const optBool = (a: Args, k: string) => a[k] as boolean | undefined;

/** The `{ noteId, content }` pairs an across-notes replace carries. Read through one function so the
 *  command, its precheck and its label all see the same list. */
type TextEditArg = { noteId: string; content: string };
const editsOf = (a: Args) => (a.changes as TextEditArg[] | undefined) ?? [];

/** The find options a replace call carries. Both are optional and both default to the find bar's own
 *  defaults: literal, case-insensitive, not whole-word. */
const findOptions = (a: Args) => ({ caseSensitive: optBool(a, "caseSensitive"), wholeWord: optBool(a, "wholeWord") });

/** Regex mode for the replace commands. It is one flag on the same command, not a second command: a regex
 *  replace has to be one labelled history entry that undo reverses like any other edit, and a second
 *  command would be a second path through the history. */
const regexMode = (a: Args) => optBool(a, "regex") === true;

/** Spread keeps any field a later schema adds (PR #23 adds optional fields to Note), so a command does
 *  not have to know about them. The cast is the price of a state type that carries more than notes and
 *  folders; the command layer never looks at anything else. */
const withNotes = <S extends NotesState>(state: S, notes: Note[]): S => ({ ...state, notes });

/** Favouriting a note and un-favouriting it. Turning one on stamps the moment it was favourited, which is
 *  what the list orders by; turning one on that is already favourite keeps the moment it already had, so
 *  a double tap cannot reorder the list. Turning one off removes the field rather than writing zero, so a
 *  note that was never favourited and a note that stopped being one are stored the same way.
 *
 *  `updated` is deliberately untouched: a star is not an edit of the note. Stamping it would move the note
 *  to the top of an updated-ordered list and write a revision for a change to none of its text. */
function withFavourite(note: Note, on: boolean, at: number): Note {
  if (!on) {
    if (!isFavourite(note)) return note;
    const { favouritedAt: _gone, ...rest } = note;
    return rest;
  }
  if (isFavourite(note)) return note;
  return { ...note, favouritedAt: at };
}


export function noteCommands<S extends NotesState>(deps: NoteCommandDeps): CommandDef<S>[] {
  /** The notes a new or renamed title has to avoid. A trashed note is out of the tree, out of search and
   *  out of every [[link]], so it does not hold a title: creating "Alpha" beside a trashed "Alpha" makes
   *  "Alpha", and renaming a live note to a trashed note's title is allowed. Counting trashed notes here
   *  would make a title unavailable for as long as anything sits in the trash. */
  const liveNotes = (state: S): Note[] => (deps.isLive ? state.notes.filter(deps.isLive) : state.notes);

  const mustFind = (state: S, noteId: string): Note => {
    const note = state.notes.find((n) => n.id === noteId);
    if (!note) throw new Error("that note is not here any more");
    return note;
  };

  /** The inverse of any command that only changes a body: put the old body back. This is exact, and it
   *  is what makes the typing merge possible, because a merged entry keeps the oldest of these. */
  const bodyInverse = (state: S, noteId: string, at: number) => {
    const note = state.notes.find((n) => n.id === noteId);
    if (!note) return null;
    // `updated` is passed back explicitly. Without it the undo would put the old text back under a new
    // timestamp, and the note would look edited after being un-edited: a changed revision for a change
    // that no longer exists. With it, undo restores the note byte for byte, which is what the history
    // promises and what the tests compare.
    return { kind: "command" as const, call: textEdit({ noteId, content: note.content, at, updated: note.updated }) };
  };

  return [
    {
      id: "note.create",
      label: "New note",
      args: { id: "string", title: "string", folder: "text?", content: "text?", writtenBy: "text?", at: "number" },
      precheck(state, args) {
        if (state.notes.some((n) => n.id === str(args, "id"))) return "A note with that id already exists.";
        if (!str(args, "title").trim()) return "A note needs a title.";
        return null;
      },
      apply(state, args) {
        const at = num(args, "at");
        const title = uniqueTitle(liveNotes(state), str(args, "title").trim());
        const note: Note = {
          id: str(args, "id"),
          title,
          folder: optStr(args, "folder") ?? "",
          content: optStr(args, "content") ?? `# ${title}\n\n`,
          created: at,
          updated: at,
          // Only the assistant's mark is a value this command understands. Anything else is not written, so a
          // note's authorship cannot be set to something the app has no meaning for.
          ...(optStr(args, "writtenBy") === "ai" ? { writtenBy: "ai" as const } : {}),
        };
        return withNotes(state, [note, ...state.notes]);
      },
      affected: (_state, args) => [str(args, "id")],
    },

    {
      id: "note.duplicate",
      label: "Duplicate note",
      labelFor: (state, args) => {
        const title = state.notes.find((n) => n.id === str(args, "noteId"))?.title;
        return title ? `Duplicate "${title}"` : "Duplicate note";
      },
      args: { noteId: "string", id: "string", at: "number" },
      precheck(state, args) {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return "That note is not here any more.";
        if (isTrashed(note)) return "That note is in the Trash. Restore it first.";
        if (state.notes.some((n) => n.id === str(args, "id"))) return "A note with that id already exists.";
        return null;
      },
      // A copy is a creation, not an edit of the original: the new note gets its own id, its own
      // timestamps and a title that does not collide. Everything a person can see is carried over,
      // including the folder, so a duplicate lands beside the note it came from.
      apply(state, args) {
        const at = num(args, "at");
        const src = mustFind(state, str(args, "noteId"));
        const title = uniqueTitle(liveNotes(state), `${src.title} copy`);
        const note: Note = { ...src, id: str(args, "id"), title, created: at, updated: at };
        return withNotes(state, [note, ...state.notes]);
      },
      // One step, one undo: the snapshot covers the note that did not exist, so undo removes it and
      // redo puts the same bytes back.
      affected: (_state, args) => [str(args, "id")],
    },
    {
      id: "text.edit",
      label: "Edit note",
      // `updated` is optional and only ever set by an inverse, so undo can restore the note's timestamp
      // along with its text.
      args: { noteId: "string", content: "text", at: "number", updated: "number?" },
      precheck(state, args) {
        if (!state.notes.some((n) => n.id === str(args, "noteId"))) return "That note is not here any more.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const at = num(args, "at");
        const updated = optNum(args, "updated") ?? at;
        const content = str(args, "content");
        return withNotes(state, state.notes.map((n) => (n.id === noteId ? { ...n, content, updated } : n)));
      },
      inverse: (state, args, next) => {
        const noteId = str(args, "noteId");
        const before = state.notes.find((n) => n.id === noteId);
        const after = next.notes.find((n) => n.id === noteId);
        if (!before || !after) return null;
        return { kind: "command", call: textEdit({ noteId, content: before.content, at: after.updated, updated: before.updated }) };
      },
      mergeKey: (args) => `text.edit:${str(args, "noteId")}`,
    },

    {
      id: "note.rename",
      label: "Rename note",
      args: { noteId: "string", title: "string", at: "number" },
      precheck(state, args) {
        if (!state.notes.some((n) => n.id === str(args, "noteId"))) return "That note is not here any more.";
        if (!str(args, "title").trim()) return "A note needs a title.";
        return null;
      },
      apply(state, args) {
        const id = str(args, "noteId");
        const raw = str(args, "title").trim();
        const at = num(args, "at");
        const current = mustFind(state, id);
        const oldNormalised = norm(current.title);
        const taken = liveNotes(state).some((n) => n.id !== id && norm(n.title) === norm(raw));
        const title = taken ? uniqueTitle(liveNotes(state), raw) : raw;
        const notes = state.notes.map((n) => {
          if (n.id === id) {
            // The heading follows the title only when it was the title, exactly as the app does today.
            const content = n.content.replace(/^#\s+(.+)$/m, (m, h: string) => (norm(h.trim()) === oldNormalised ? "# " + title : m));
            return { ...n, title, content, updated: at };
          }
          const content = deps.renameLinks(n.content, current.title, title);
          return content === n.content ? n : { ...n, content, updated: at };
        });
        return withNotes(state, notes);
      },
      // No exact inverse: another note may have taken the old title in the meantime, and re-running the
      // rename with the old title would then produce a different one. A snapshot is the honest answer.
      affected: (state, _args, next) => changedIds(state, next),
    },

    {
      id: "note.move",
      label: "Move note to folder",
      args: { noteId: "string", folder: "text", at: "number" },
      precheck(state, args) {
        if (!state.notes.some((n) => n.id === str(args, "noteId"))) return "That note is not here any more.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const folder = str(args, "folder");
        const at = num(args, "at");
        return withNotes(state, state.notes.map((n) => (n.id === noteId ? { ...n, folder, updated: at } : n)));
      },
      inverse: (state, args) => {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return null;
        return { kind: "command", call: moveNote({ noteId: note.id, folder: note.folder, at: note.updated }) };
      },
    },

    {
      id: "folder.create",
      label: "New folder",
      args: { name: "string", at: "number" },
      precheck(state, args) {
        const name = str(args, "name").trim();
        if (!name) return "A folder needs a name.";
        if (state.folders.includes(name)) return `"${name}" is already a folder.`;
        return null;
      },
      apply(state, args) {
        const name = str(args, "name").trim();
        return { ...state, folders: [...state.folders, name] };
      },
      affected: () => [],
    },

    {
      id: "note.fromTemplate",
      label: "New note from template",
      args: { id: "string", templateId: "string", title: "string?", folder: "text?", at: "number" },
      precheck(state, args) {
        if (state.notes.some((n) => n.id === str(args, "id"))) return "A note with that id already exists.";
        if (!state.notes.some((n) => n.id === str(args, "templateId"))) return "That template is not here any more.";
        return null;
      },
      apply(state, args) {
        const at = num(args, "at");
        const template = mustFind(state, str(args, "templateId"));
        const title = uniqueTitle(liveNotes(state), (optStr(args, "title") ?? template.title).trim());
        const content = template.content.replace(/^#\s+.*$/m, "# " + title);
        const note: Note = {
          id: str(args, "id"),
          title,
          folder: optStr(args, "folder") ?? "",
          content,
          created: at,
          updated: at,
        };
        return withNotes(state, [note, ...state.notes]);
      },
      affected: (_state, args) => [str(args, "id")],
    },

    {
      id: "capture.append",
      label: "Quick capture",
      args: { noteId: "string", text: "string", at: "number" },
      precheck(state, args) {
        if (!state.notes.some((n) => n.id === str(args, "noteId"))) return "Today's note is not here any more.";
        if (!str(args, "text").trim()) return "There is nothing to capture.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const at = num(args, "at");
        const line = `- ${str(args, "text").trim()}`;
        return withNotes(state, state.notes.map((n) => (n.id === noteId ? { ...n, content: `${n.content.replace(/\s+$/, "")}\n${line}\n`, updated: at } : n)));
      },
      inverse: (state, args, next) => bodyInverse(state, str(args, "noteId"), num(args, "at")) ?? null,
    },

    {
      // Appending a block verbatim, which is what an attachment is: `capture.append` prefixes a list item
      // and trims, and an attachment's markdown is neither. Through the command layer so the reference
      // lands in the one Undo history with every other edit, instead of a `setNotes` the history never saw.
      id: "note.append",
      label: "Attach to note",
      args: { noteId: "string", text: "string", at: "number" },
      precheck(state, args) {
        if (!state.notes.some((n) => n.id === str(args, "noteId"))) return "That note is not here any more.";
        if (!str(args, "text").trim()) return "There is nothing to attach.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const at = num(args, "at");
        const text = str(args, "text");
        return withNotes(state, state.notes.map((n) => (n.id === noteId ? { ...n, content: `${n.content.replace(/\s+$/, "")}${text}`, updated: at } : n)));
      },
      inverse: (state, args) => bodyInverse(state, str(args, "noteId"), num(args, "at")),
    },

    {
      id: "text.insert",
      label: "Insert text",
      args: { noteId: "string", index: "int", text: "text", at: "number" },
      precheck(state, args) {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return "That note is not here any more.";
        const index = num(args, "index");
        if (index < 0 || index > note.content.length) return "That position is outside the note.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const index = num(args, "index");
        const at = num(args, "at");
        const insert = str(args, "text");
        return withNotes(state, state.notes.map((n) => (n.id === noteId ? { ...n, content: n.content.slice(0, index) + insert + n.content.slice(index), updated: at } : n)));
      },
      inverse: (state, args) => bodyInverse(state, str(args, "noteId"), num(args, "at")),
    },

    {
      id: "text.wrap",
      label: "Format selection",
      args: { noteId: "string", start: "int", end: "int", left: "string", right: "text?", placeholder: "text?", at: "number" },
      precheck(state, args) {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return "That note is not here any more.";
        const start = num(args, "start");
        const end = num(args, "end");
        if (start < 0 || end < start || end > note.content.length) return "That selection is outside the note.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const start = num(args, "start");
        const end = num(args, "end");
        const at = num(args, "at");
        const left = str(args, "left");
        const right = optStr(args, "right") ?? "";
        const placeholder = optStr(args, "placeholder") ?? "";
        return withNotes(state, state.notes.map((n) => {
          if (n.id !== noteId) return n;
          const middle = n.content.slice(start, end) || placeholder;
          return { ...n, content: n.content.slice(0, start) + left + middle + right + n.content.slice(end), updated: at };
        }));
      },
      inverse: (state, args) => bodyInverse(state, str(args, "noteId"), num(args, "at")),
    },

    {
      id: "line.prefix",
      label: "Prefix the line",
      args: { noteId: "string", caret: "int", prefix: "string", at: "number" },
      precheck(state, args) {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return "That note is not here any more.";
        const caret = num(args, "caret");
        if (caret < 0 || caret > note.content.length) return "That position is outside the note.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const caret = num(args, "caret");
        const prefix = str(args, "prefix");
        const at = num(args, "at");
        return withNotes(state, state.notes.map((n) => {
          if (n.id !== noteId) return n;
          const lineStart = n.content.lastIndexOf("\n", caret - 1) + 1;
          return { ...n, content: n.content.slice(0, lineStart) + prefix + n.content.slice(lineStart), updated: at };
        }));
      },
      inverse: (state, args) => bodyInverse(state, str(args, "noteId"), num(args, "at")),
    },

    {
      id: "text.replaceAll",
      label: "Replace all",
      args: { noteId: "string", query: "string", replacement: "text", caseSensitive: "boolean?", wholeWord: "boolean?", regex: "boolean?", at: "number" },
      precheck(state, args) {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return "That note is not here any more.";
        if (regexMode(args)) {
          // An invalid pattern is a refusal carrying the engine's own reason, so nothing is written and no
          // history entry is created for a replace that could not run.
          const scan = regexMatches(note.content, str(args, "query"), findOptions(args));
          if (!scan.ok) return scan.error;
          if (!scan.matches.length) return "There is nothing to replace.";
          return null;
        }
        if (!findAll(note.content, str(args, "query"), findOptions(args)).length) return "There is nothing to replace.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const at = num(args, "at");
        return withNotes(state, state.notes.map((n) => {
          if (n.id !== noteId) return n;
          if (regexMode(args)) {
            const rx = replaceWithRegex(n.content, str(args, "query"), str(args, "replacement"), findOptions(args));
            return rx.ok ? { ...n, content: rx.text, updated: at } : n;
          }
          const out = replaceAllText(n.content, str(args, "query"), str(args, "replacement"), findOptions(args));
          return { ...n, content: out.text, updated: at };
        }));
      },
      inverse: (state, args) => bodyInverse(state, str(args, "noteId"), num(args, "at")),
      // No merge, ever. A replace is not typing: if it merged with the next keystroke, one undo would take
      // back both and the person reading the history could not tell which.
      mergeKey: () => null,
    },

    {
      id: "text.replace",
      label: "Replace",
      // `offset` is where the match starts, not the clock: `at` stays the timestamp on every command, so a
      // session can fill it in and a reader never has to ask which one this is.
      args: { noteId: "string", query: "string", replacement: "text", offset: "int", caseSensitive: "boolean?", wholeWord: "boolean?", regex: "boolean?", at: "number" },
      precheck(state, args) {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return "That note is not here any more.";
        const offset = num(args, "offset");
        if (regexMode(args)) {
          const scan = regexMatches(note.content, str(args, "query"), findOptions(args));
          if (!scan.ok) return scan.error;
          if (!scan.matches.some((m) => m.start === offset)) return "There is nothing to replace there.";
          return null;
        }
        if (!findAll(note.content, str(args, "query"), findOptions(args)).some((m) => m.start === offset)) {
          return "There is nothing to replace there.";
        }
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const at = num(args, "at");
        return withNotes(state, state.notes.map((n) => {
          if (n.id !== noteId) return n;
          if (regexMode(args)) {
            const rx = replaceRegexMatchAt(n.content, str(args, "query"), str(args, "replacement"), num(args, "offset"), findOptions(args));
            return rx.ok && rx.count ? { ...n, content: rx.text, updated: at } : n;
          }
          const out = replaceMatchText(n.content, str(args, "query"), str(args, "replacement"), num(args, "offset"), findOptions(args));
          return out.count ? { ...n, content: out.text, updated: at } : n;
        }));
      },
      inverse: (state, args) => bodyInverse(state, str(args, "noteId"), num(args, "at")),
      mergeKey: () => null,
    },

    {
      id: "text.replaceAcross",
      label: "Replace in all notes",
      // One step, and the history says how many notes it touched: an across-notes replace that recorded
      // one entry per note would take N undos for one action, and merging it into the next keystroke would
      // take back a replace and a keystroke together.
      labelFor: (_state, args) => {
        const n = editsOf(args).length;
        return `Replace in ${n} ${n === 1 ? "note" : "notes"}`;
      },
      args: { changes: "edits", at: "number" },
      precheck(state, args) {
        const changes = editsOf(args);
        if (!changes.length) return "There is nothing to replace.";
        for (const change of changes) {
          if (!state.notes.some((n) => n.id === change.noteId)) return "A note in that replace is not here any more.";
        }
        return null;
      },
      apply(state, args) {
        const at = num(args, "at");
        const byId = new Map(editsOf(args).map((c) => [c.noteId, c.content] as const));
        return withNotes(state, state.notes.map((n) => {
          const content = byId.get(n.id);
          return content === undefined ? n : { ...n, content, updated: at };
        }));
      },
      // A snapshot over exactly the notes whose bytes changed: the inverse is "put these bodies back",
      // which is exact because the command carries the whole body, not a diff against it.
      affected: (state, _args, next) => changedIds(state, next),
      mergeKey: () => null,
    },

    {
      id: "note.delete",
      label: "Delete note",
      // The history names the note, so undo can say which one came back: "Undid Delete \"Alpha\"".
      labelFor: (state, args) => {
        const title = state.notes.find((n) => n.id === str(args, "noteId"))?.title;
        return title ? `Delete "${title}"` : "Delete note";
      },
      args: { noteId: "string", at: "number" },
      precheck(state, args) {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return "That note is not here any more.";
        if (isTrashed(note)) return "That note is already in the Trash.";
        return null;
      },
      apply(state, args) {
        // The trash's own move, so the note keeps its row, its content, its folder and its links, and the
        // Trash view, the restore and the empty-trash path all see exactly what they see today.
        return withNotes(state, softDelete(state.notes, str(args, "noteId"), num(args, "at")));
      },
      // Undo runs the trash's own restore rather than putting the old bytes back. If another live note
      // took this title while this one was in the trash, restoring the bytes would leave two live notes
      // with one title and every [[link]] pointing at whichever came first; `restoreNote` renames in that
      // case, and undo obeys the same rule as the Trash view instead of inventing a second one.
      inverse: (_state, args) => ({ kind: "command", call: restoreFromTrash({ noteId: str(args, "noteId"), at: num(args, "at") }) }),
    },

    {
      id: "note.restore",
      label: "Restore note",
      args: { noteId: "string", at: "number" },
      precheck(state, args) {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        if (!note) return "That note is not here any more.";
        if (!isTrashed(note)) return "That note is not in the Trash.";
        return null;
      },
      apply(state, args) {
        const outcome = restoreTrashed(state.notes, str(args, "noteId"));
        return withNotes(state, outcome.notes);
      },
      // A snapshot, not a second delete: undoing a restore has to put the note back in the trash exactly
      // as it was, including the title it had there. `note.delete` would file it under whatever title the
      // restore gave it, which is a different note with a different name.
      affected: (_state, args) => [str(args, "noteId")],
    },

    {
      id: "note.favourite",
      label: "Favourite",
      // The history says which way it went, because "Undid Favourite" alone does not say whether the star
      // came off or went on.
      labelFor: (state, args) => {
        const note = state.notes.find((n) => n.id === str(args, "noteId"));
        const on = optBool(args, "on") ?? (note ? !isFavourite(note) : true);
        return on ? "Add to favourites" : "Remove from favourites";
      },
      args: { noteId: "string", at: "number", on: "boolean?" },
      precheck(state, args) {
        if (!state.notes.some((n) => n.id === str(args, "noteId"))) return "That note is not here any more.";
        return null;
      },
      apply(state, args) {
        const noteId = str(args, "noteId");
        const at = num(args, "at");
        const note = state.notes.find((n) => n.id === noteId);
        const on = optBool(args, "on") ?? (note ? !isFavourite(note) : false);
        return withNotes(state, state.notes.map((n) => (n.id === noteId ? withFavourite(n, on, at) : n)));
      },
      // A snapshot, not a second toggle. Undoing a removal has to restore the moment the note was
      // favourited, and a toggle would mint the undo's own clock as the new one: the note would come back
      // at the top of the list, which is not where it was.
      affected: (_state, args) => [str(args, "noteId")],
    },

    {
      id: "vault.import",
      label: "Import an Obsidian vault",
      // The notes wait in lib/vault-stage.ts, keyed by the token: a thousand notes do not belong in a
      // command's arguments, and the undo record is built from the notes themselves, not from this call.
      args: { token: "string", fileIds: "text?", at: "number" },
      precheck(state, args) {
        const staged = peekVault(str(args, "token"));
        if (!staged) return "That import is no longer in memory, so nothing was imported. Import the vault again.";
        if (staged.notes.length === 0) return "There was nothing in that vault to import.";
        // A note id that is already here would mean the same import ran twice. Refusing is the honest
        // answer: the second copy would carry the same ids and the undo record would be ambiguous.
        if (staged.notes.some((n) => state.notes.some((x) => x.id === n.id))) return "Those notes are already in this notebook.";
        return null;
      },
      apply(state, args) {
        const staged = peekVault(str(args, "token"));
        if (!staged) return state;
        const folders = [...state.folders];
        for (const f of staged.folders) if (!folders.includes(f)) folders.push(f);
        return { ...state, notes: [...staged.notes, ...state.notes], folders };
      },
      // Every note it adds, so the registry's snapshot can take the whole import back in one step.
      affected: (_state, args) => peekVault(str(args, "token"))?.notes.map((n) => n.id) ?? [],
    },
  ];
}

/* Typed call builders. A shortcut, a palette entry or a component builds one of these, so the argument
 * names are checked where they are written instead of at the dispatcher. */
export const createNote = (a: { id: string; title: string; folder?: string; content?: string; writtenBy?: "ai"; at?: number }): CommandCall =>
  ({ id: "note.create", args: { ...a } });
/** One call for a whole vault: the notes are staged, and `fileIds` is what the import stored, so undoing
 *  the import can take those bytes with it. */
export const vaultImport = (a: { token: string; fileIds?: string; at?: number }): CommandCall =>
  ({ id: "vault.import", args: { ...a } });
export const duplicateNote = (a: { noteId: string; id: string; at?: number }): CommandCall =>
  ({ id: "note.duplicate", args: { ...a } });
export const textEdit = (a: { noteId: string; content: string; at?: number; updated?: number }): CommandCall =>
  ({ id: "text.edit", args: { ...a } });
export const renameNote = (a: { noteId: string; title: string; at?: number }): CommandCall =>
  ({ id: "note.rename", args: { ...a } });
export const moveNote = (a: { noteId: string; folder: string; at?: number }): CommandCall =>
  ({ id: "note.move", args: { ...a } });
export const createFolder = (a: { name: string; at?: number }): CommandCall =>
  ({ id: "folder.create", args: { ...a } });
export const fromTemplate = (a: { id: string; templateId: string; title?: string; folder?: string; at?: number }): CommandCall =>
  ({ id: "note.fromTemplate", args: { ...a } });
export const deleteNote = (a: { noteId: string; at?: number }): CommandCall =>
  ({ id: "note.delete", args: { ...a } });
export const restoreFromTrash = (a: { noteId: string; at?: number }): CommandCall =>
  ({ id: "note.restore", args: { ...a } });
/** The star's call: it flips whatever the note is now. `favouriteNote` is the explicit form, for a menu
 *  entry or a batch, where the caller knows which way it wants it. */
export const toggleFavourite = (a: { noteId: string; at?: number }): CommandCall =>
  ({ id: "note.favourite", args: { ...a } });
export const favouriteNote = (a: { noteId: string; on: boolean; at?: number }): CommandCall =>
  ({ id: "note.favourite", args: { ...a } });
export const appendCapture = (a: { noteId: string; text: string; at?: number }): CommandCall =>
  ({ id: "capture.append", args: { ...a } });
export const insertText = (a: { noteId: string; index: number; text: string; at?: number }): CommandCall =>
  ({ id: "text.insert", args: { ...a } });
export const appendToNote = (a: { noteId: string; text: string; at?: number }): CommandCall =>
  ({ id: "note.append", args: { ...a } });
export const wrapSelection = (a: { noteId: string; start: number; end: number; left: string; right?: string; placeholder?: string; at?: number }): CommandCall =>
  ({ id: "text.wrap", args: { ...a } });
export const prefixLine = (a: { noteId: string; caret: number; prefix: string; at?: number }): CommandCall =>
  ({ id: "line.prefix", args: { ...a } });
export const replaceAllInNote = (a: { noteId: string; query: string; replacement: string; caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean; at?: number }): CommandCall =>
  ({ id: "text.replaceAll", args: { ...a } });
export const replaceInNote = (a: { noteId: string; query: string; replacement: string; offset: number; caseSensitive?: boolean; wholeWord?: boolean; regex?: boolean; at?: number }): CommandCall =>
  ({ id: "text.replace", args: { ...a } });
export const replaceAcrossNotes = (a: { changes: { noteId: string; content: string }[]; at?: number }): CommandCall =>
  ({ id: "text.replaceAcross", args: { ...a } });
