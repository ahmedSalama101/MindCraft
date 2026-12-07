/** Spaces: the list of notebooks a device holds, and the one-time move of the single notebook into the
 *  first of them (ADR-0024).
 *
 * A space is an id and a name in one index record (`spaces`). Its notes and folders live in their own
 * record (`workspace:<id>`) in exactly the shape the single notebook always had, so every surface keeps
 * taking `{ notes, folders }` and scoping is by construction: the app loads one space and hands that array
 * to everything. Nothing here adds an object store, so the database stays at version 2 and no device sees
 * an upgrade.
 *
 * The migration is the reason this module exists before anything calls it. It writes the index first, so a
 * retry reuses the same space id; it copies the old notebook verbatim, reads it back and compares before it
 * deletes anything; and it never deletes what it could not prove it copied. A notebook that cannot be moved
 * stays exactly where it is, which is the only failure this file is allowed to have.
 */
import {
  DOCS,
  SPACES_KEY,
  WORKSPACE_KEY,
  describeStorageError,
  docKeys,
  putRecords,
  readDoc,
  updateDoc,
  writeDoc,
  writeIfRevision,
  workspaceKey,
} from "./store";
import { type MergeConflict, mergeNotebooks } from "./merge-notes";
import type { Workspace } from "./store";
import { type Note, type NoteRepairs, sanitizeFolders } from "./notes";
import { loadStoredNotes } from "./startup";
import { patchSettings, readSettings } from "./settings";

export type Space = {
  id: string;
  name: string;
  created: number;
  /** Soft delete: the record stays so the notes can come back, and every live list filters it out. */
  deletedAt?: number;
};

export type SpacesIndex = { spaces: Space[]; schemaVersion: number };

export const SPACES_SCHEMA_VERSION = 1;
export const DEFAULT_SPACE_NAME = "Notes";
/** The name a record gets when the index has never heard of it. It is shown, never hidden. */
export const RECOVERED_SPACE_NAME = "Recovered";

export { workspaceKey };

/** A v4 UUID. `randomUUID` needs a secure context and the app is meant to run when it is opened over plain
 *  HTTP on a local network, so the fallback builds one from `getRandomValues`; where even that is missing
 *  the id is only as good as Math.random, which is enough for a key that never leaves the device. */
export function newSpaceId(): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = new Uint8Array(16);
  if (c && typeof c.getRandomValues === "function") c.getRandomValues(bytes);
  else for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function liveSpaces(spaces: Space[]): Space[] {
  return spaces.filter((space) => space.deletedAt === undefined);
}

/** Which space a stored preference points at. An id that is unknown, missing, or names a deleted space
 *  opens the first live one: a preference must never be a reason to refuse a notebook. */
export function resolveSpaceId(spaces: Space[], wanted: string | undefined): string {
  const live = liveSpaces(spaces);
  if (wanted && live.some((space) => space.id === wanted)) return wanted;
  return live.length > 0 ? live[0].id : "";
}

/** Checks an index record before anything is built on it. A record that fails here is reported as damaged
 *  rather than replaced: rebuilding the index over a real space list is how the list gets lost. */
export function validateSpaces(raw: unknown): { index: SpacesIndex | null; problems: string[] } {
  const problems: string[] = [];
  const record = raw && typeof raw === "object" ? (raw as { spaces?: unknown; schemaVersion?: unknown }) : null;
  if (!record) return { index: null, problems: ["the record is not an object"] };
  if (!Array.isArray(record.spaces)) problems.push("spaces is not a list");
  const version = record.schemaVersion;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1 || version > SPACES_SCHEMA_VERSION) {
    problems.push(`schemaVersion ${String(version)} is not one this build writes (${SPACES_SCHEMA_VERSION})`);
  }
  const spaces: Space[] = [];
  if (Array.isArray(record.spaces)) {
    if (record.spaces.length === 0) problems.push("the list of spaces is empty");
    const seen = new Set<string>();
    for (const entry of record.spaces) {
      if (!entry || typeof entry !== "object") {
        problems.push("a space is not an object");
        continue;
      }
      const { id, name, created, deletedAt } = entry as Partial<Space>;
      if (typeof id !== "string" || id.trim() === "") problems.push("a space has no id");
      else if (seen.has(id)) problems.push(`the id ${id} appears twice`);
      else seen.add(id);
      if (typeof name !== "string" || name.trim() === "") problems.push("a space has no name");
      if (typeof created !== "number" || !Number.isFinite(created)) problems.push("a space has no created time");
      if (deletedAt !== undefined && (typeof deletedAt !== "number" || !Number.isFinite(deletedAt))) {
        problems.push("a space has a deleted time that is not a number");
      }
      if (typeof id === "string" && typeof name === "string" && typeof created === "number") {
        spaces.push(deletedAt === undefined ? { id, name, created } : { id, name, created, deletedAt });
      }
    }
  }
  return problems.length > 0 ? { index: null, problems } : { index: { spaces, schemaVersion: version as number }, problems };
}

export type SpacesRecord =
  | { status: "absent" }
  | { status: "ok"; index: SpacesIndex }
  | { status: "invalid"; problems: string[] };

/** A first launch has no index; a damaged one has an index nobody can trust. The two are told apart here so
 *  no caller can treat "damaged" as "nothing here" and write a fresh index over a real list. */
export async function readSpaces(): Promise<SpacesRecord> {
  const raw = await readDoc<unknown>(SPACES_KEY);
  if (raw === null) return { status: "absent" };
  const { index, problems } = validateSpaces(raw);
  return index ? { status: "ok", index } : { status: "invalid", problems };
}

export async function writeSpaces(index: SpacesIndex): Promise<void> {
  await writeDoc(SPACES_KEY, index);
}

export type EnsureSpacesResult =
  | { status: "ready"; spaces: Space[]; migrated: boolean; recovered: string[] }
  | { status: "failed"; error: string; spaces: Space[]; migrated: boolean; recovered: string[] };

/** Deep equality on the stored value with object keys sorted. Two records holding the same data in a
 *  different key order are the same notebook: refusing to finish a migration over key order would leave a
 *  device stuck between two copies that are identical, with the old key never deleted. */
function canonical(value: unknown): string {
  return JSON.stringify(value, (_key, v) =>
    v && typeof v === "object" && !Array.isArray(v)
      ? Object.fromEntries(
          Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
        )
      : v,
  );
}

/** The notebook is its notes and its folders. A record also carries a revision (`rev`, written by the merge
 *  that makes two tabs safe) and, for the mirror, a marker: neither is the user's data, and a copy that
 *  differs only in them is the same notebook. */
export const sameNotebook = (a: Workspace, b: Workspace) =>
  canonical({ notes: a.notes, folders: a.folders }) === canonical({ notes: b.notes, folders: b.folders });

const indexOf = (spaces: Space[]): SpacesIndex => ({ spaces, schemaVersion: SPACES_SCHEMA_VERSION });

/** Reads the old notebook, proves the copy, and only then deletes it. Idempotent: every start runs this and
 *  a start with nothing to do writes nothing.
 *
 *  The order is the design. The index goes first, so a retry after a failure finds the same space id and
 *  finishes the copy into it instead of making a second space. The copy is compared with the original by
 *  JSON string equality, which is the same prove-it-then-delete discipline the localStorage move uses. A
 *  copy that cannot be proven leaves the old key alone and reports a failed migration; the next start tries
 *  again. */
export async function ensureSpaces(now: number = Date.now()): Promise<EnsureSpacesResult> {
  let spaces: Space[] = [];
  let migrated = false;
  const recovered: string[] = [];
  try {
    const record = await readSpaces();
    if (record.status === "invalid") {
      return {
        status: "failed",
        error: `The list of spaces on this device could not be read (${record.problems.join("; ")}), so nothing was moved. Your notes are still where they were.`,
        spaces,
        migrated,
        recovered,
      };
    }
    spaces = record.status === "ok" ? [...record.index.spaces] : [];
    const legacy = await readDoc<Workspace>(WORKSPACE_KEY);

    if (spaces.length === 0) {
      // The index is created inside one read-write transaction, so two tabs opening at once cannot each make
      // a space. Writing it outside a transaction did exactly that: the loser's record came back on the next
      // start as a "Recovered" space holding a second copy of the same notebook.
      const candidate: Space = { id: newSpaceId(), name: DEFAULT_SPACE_NAME, created: now };
      const committed = await updateDoc<SpacesIndex | null>(SPACES_KEY, (current) => {
        if (current !== null) {
          const existing = validateSpaces(current).index;
          if (existing) return existing;
          throw new Error("The list of spaces on this device could not be read, so nothing was moved.");
        }
        // Index first: a retry then finds this id and finishes the copy into it rather than starting over.
        return indexOf([candidate]);
      });
      spaces = committed === null ? [candidate] : [...committed.spaces];
    }

    if (legacy !== null && !isMirrorRecord(legacy)) {
      // A record without the marker is a notebook an older build wrote, not the mirror this build keeps, so
      // either the copy never ran or it was never proven. Both are finished the same way, into the first
      // space, which is the id the index has held since the first run.
      const target = liveSpaces(spaces)[0] ?? spaces[0];
      const key = workspaceKey(target.id);
      const existing = await readDoc<Workspace>(key);
      if (existing !== null && !sameNotebook(existing, legacy)) {
        return {
          status: "failed",
          error:
            "This device holds two different copies of your notebook: one already in a space, one older one beside it. MindCraft left both untouched so neither is lost.",
          spaces,
          migrated,
          recovered,
        };
      }
      if (existing === null) await writeDoc(key, legacy);
      const back = await readDoc<Workspace>(key);
      if (back === null || !sameNotebook(back, legacy)) {
        return {
          status: "failed",
          error:
            "MindCraft could not prove that your notes were copied, so it left the original where it was. Reload to try again.",
          spaces,
          migrated,
          recovered,
        };
      }
      // The record is not deleted any more: it is rewritten as the marked mirror, so a build without spaces
      // opens on the notebook instead of on an empty page. A failed write here is not a failed migration -
      // the notes are in the space either way - and it heals on the next start, because the record is still
      // unmarked and this block runs again.
      await writeMirror(legacy.notes, legacy.folders);
      migrated = true;
    }

    // A device that has spaces and no mirror (one that migrated before the record was kept) gets one now,
    // and a device whose mirror went missing gets it back. One read and one write, once: after this the
    // record is marked, and a marked record is left alone by the block above.
    if (legacy === null) {
      const openId = await currentSpaceOf(indexOf(spaces));
      const openDoc = await readDoc<Workspace>(workspaceKey(openId));
      if (openDoc !== null) await writeMirror(openDoc.notes, openDoc.folders);
    }

    // A record the index never listed is a notebook that exists: a build that wrote a space this one has
    // never heard of, or one that died between the index and the copy. It is shown as Recovered, never hidden.
    const known = new Set(spaces.map((space) => workspaceKey(space.id)));
    const strays: Space[] = [];
    for (const key of await docKeys()) {
      if (!key.startsWith("workspace:") || known.has(key)) continue;
      const id = key.slice("workspace:".length);
      if (id === "") continue;
      const stray = await readDoc<Workspace>(key);
      if (stray === null) continue;
      strays.push({ id, name: RECOVERED_SPACE_NAME, created: now });
    }
    if (strays.length > 0) {
      // Same transaction discipline: a second tab appending at the same moment adds only the ids the
      // committed index does not already list, so a record is never listed twice.
      const committed = await updateDoc<SpacesIndex | null>(SPACES_KEY, (current) => {
        const stored = current === null ? null : validateSpaces(current).index;
        // A record that turned damaged between the first read and this transaction aborts it, exactly as the
        // create path does. Falling back to the list in memory would rebuild an index over one that may list
        // spaces this build never saw, which is the one way this transaction could lose a space.
        if (current !== null && stored === null) {
          throw new Error("The list of spaces on this device could not be read, so nothing was moved.");
        }
        const base = stored ?? indexOf(spaces);
        const listed = new Set(base.spaces.map((space) => space.id));
        const added = strays.filter((space) => !listed.has(space.id));
        return added.length === 0 ? base : indexOf([...base.spaces, ...added]);
      });
      if (committed !== null) spaces = [...committed.spaces];
      for (const stray of strays) if (spaces.some((space) => space.id === stray.id)) recovered.push(stray.id);
    }

    return { status: "ready", spaces, migrated, recovered };
  } catch (err) {
    return { status: "failed", error: describeStorageError(err), spaces, migrated, recovered };
  }
}

/* ------------------------------------------------------------------------------------------------
 * The operations a surface calls.
 *
 * Every one of them changes the index inside one read-write transaction, so two tabs cannot both read
 * the old list and write over each other's change, and a record that turns damaged between the read and
 * the write aborts the transaction instead of rebuilding the index over a real list. They return a union
 * rather than throwing, because a refusal is something the person has to read ("this is the only space",
 * "that space is gone"), and a storage failure is a sentence the save banner already knows how to show.
 * ---------------------------------------------------------------------------------------------- */

/** Long enough for a name a person recognises, short enough for a switcher row on a phone. Not truncated
 *  silently: the name is cleaned on the way in, so what is stored is what the person typed. */
export const MAX_SPACE_NAME = 60;

/** A name as the index stores it: control characters out, runs of whitespace collapsed, trimmed, capped.
 *  Empty means the name was not usable, and every caller refuses that instead of inventing one. */
export function cleanSpaceName(raw: unknown): string {
  if (typeof raw !== "string") return "";
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_SPACE_NAME);
}

/** A refusal is a sentence for the person; a failure is a storage problem the banner describes. They are
 *  kept apart because the UI treats them differently: one is answered by doing something else, the other
 *  by retrying or freeing space. */
export type SpaceRefusal = { status: "refused"; reason: string };
export type SpaceFailure = { status: "failed"; error: string };

class NoIndex extends Error {
  constructor() {
    super("This device has no list of spaces yet, so nothing was changed. Reload the app to finish setting it up.");
  }
}

class DamagedIndex extends Error {
  constructor(problems: string[]) {
    super(`The list of spaces on this device could not be read (${problems.join("; ")}), so nothing was changed.`);
  }
}

class UnknownSpace extends Error {
  constructor() {
    super("That space is not on this device any more, so nothing was changed.");
  }
}

class LastSpace extends Error {
  constructor() {
    super("This is the only space on the device, and MindCraft always keeps one. Create another space first.");
  }
}

/** Refusals are the three errors above and nothing else; anything thrown by the store is a failure. */
function refusal(err: unknown): SpaceRefusal | null {
  if (err instanceof NoIndex || err instanceof DamagedIndex || err instanceof UnknownSpace || err instanceof LastSpace) {
    return { status: "refused", reason: err.message };
  }
  return null;
}

/** The index, or a refusal that says why there is nothing to change. */
async function indexNow(): Promise<SpacesIndex> {
  const record = await readSpaces();
  if (record.status === "absent") throw new NoIndex();
  if (record.status === "invalid") throw new DamagedIndex(record.problems);
  return record.index;
}

/** Reads, changes and writes the index in one transaction. The change runs against the record as it is at
 *  that moment, not against the copy this tab read earlier. */
function changeIndex(change: (index: SpacesIndex) => SpacesIndex): Promise<SpacesIndex> {
  return updateDoc<SpacesIndex>(SPACES_KEY, (current) => {
    if (current === null) throw new NoIndex();
    const { index, problems } = validateSpaces(current);
    if (!index) throw new DamagedIndex(problems);
    return change(index);
  });
}

export type SpaceList =
  | { status: "ok"; live: Space[]; deleted: Space[] }
  | { status: "absent" }
  | { status: "invalid"; problems: string[] };

/** What a switcher shows: the live spaces in the order they were made, and the deleted ones newest first.
 *  `absent` is a device that has not started yet, and `invalid` is a list nobody can trust; they are kept
 *  apart so a caller cannot draw an empty switcher over a real list. */
export async function listSpaces(): Promise<SpaceList> {
  const record = await readSpaces();
  if (record.status !== "ok") return record;
  return {
    status: "ok",
    live: liveSpaces(record.index.spaces),
    deleted: record.index.spaces
      .filter((space) => space.deletedAt !== undefined)
      .sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
  };
}

export type CreateSpaceResult =
  | { status: "created"; space: Space; spaces: Space[] }
  | SpaceRefusal
  | SpaceFailure;

/** A new, empty space. Creating does not switch to it: which space the app is showing is the surface's
 *  decision, and a create that also switched would move the person out of what they were writing. */
export async function createSpace(name: string, now: number = Date.now()): Promise<CreateSpaceResult> {
  const clean = cleanSpaceName(name);
  if (!clean) return { status: "refused", reason: "A space needs a name." };
  // Two spaces may share a name: a space is found by its id, and nothing in the app resolves a space by
  // name the way a wiki link resolves a note by title. Refusing a duplicate would be a rule the person
  // never asked for, and one they cannot see the reason for.
  const space: Space = { id: newSpaceId(), name: clean, created: now };
  try {
    const index = await changeIndex((current) => indexOf([...current.spaces, space]));
    return { status: "created", space, spaces: index.spaces };
  } catch (err) {
    return refusal(err) ?? { status: "failed", error: describeStorageError(err) };
  }
}

export type RenameSpaceResult =
  | { status: "renamed"; space: Space; spaces: Space[] }
  | SpaceRefusal
  | SpaceFailure;

export async function renameSpace(id: string, name: string): Promise<RenameSpaceResult> {
  const clean = cleanSpaceName(name);
  if (!clean) return { status: "refused", reason: "A space needs a name." };
  try {
    const index = await changeIndex((current) => {
      if (!current.spaces.some((space) => space.id === id)) throw new UnknownSpace();
      return indexOf(current.spaces.map((space) => (space.id === id ? { ...space, name: clean } : space)));
    });
    const space = index.spaces.find((candidate) => candidate.id === id);
    if (!space) throw new UnknownSpace();
    return { status: "renamed", space, spaces: index.spaces };
  } catch (err) {
    return refusal(err) ?? { status: "failed", error: describeStorageError(err) };
  }
}

export type DeleteSpaceResult =
  | {
      status: "deleted";
      space: Space;
      spaces: Space[];
      /** The space the app should open next. The same as before unless the deleted one was current. */
      currentSpaceId: string;
      switched: boolean;
      /** False when the delete committed but the pointer could not be written. Harmless: an unknown id
       *  resolves to the first live space, so the next start opens the right notebook anyway. */
      pointerSaved: boolean;
    }
  | SpaceRefusal
  | SpaceFailure;

/** Soft delete: the stamp goes on the index entry and the space's record is not read, written or touched.
 *  Restoring clears the stamp and the notebook is exactly what it was, because nothing rewrote it. */
export async function deleteSpace(id: string, now: number = Date.now()): Promise<DeleteSpaceResult> {
  try {
    const before = await indexNow();
    const target = before.spaces.find((space) => space.id === id);
    if (!target) throw new UnknownSpace();
    const pointerBefore = await currentSpaceOf(before);
    if (target.deletedAt !== undefined) {
      // Deleting twice is the same delete. Saying so is friendlier than a refusal, and it must not move
      // the deleted time: that stamp is what the restore list sorts by.
      return { status: "deleted", space: target, spaces: before.spaces, currentSpaceId: pointerBefore, switched: false, pointerSaved: true };
    }
    if (liveSpaces(before.spaces).length <= 1) throw new LastSpace();
    const index = await changeIndex((current) => {
      const found = current.spaces.find((space) => space.id === id);
      if (!found) throw new UnknownSpace();
      if (found.deletedAt !== undefined) return current;
      if (liveSpaces(current.spaces).length <= 1) throw new LastSpace();
      return indexOf(current.spaces.map((space) => (space.id === id ? { ...found, deletedAt: now } : space)));
    });
    const space = index.spaces.find((candidate) => candidate.id === id) ?? { ...target, deletedAt: now };
    const switched = pointerBefore === id;
    const currentSpaceId = switched ? resolveSpaceId(index.spaces, undefined) : pointerBefore;
    const pointerSaved = switched && currentSpaceId ? await rememberSpace(currentSpaceId) : true;
    // Deleting the open space moves the person to another one, and the mirror has to move with them or an
    // older build would open on a notebook that has just been deleted.
    if (switched) await mirrorCurrentSpace();
    return { status: "deleted", space, spaces: index.spaces, currentSpaceId, switched, pointerSaved };
  } catch (err) {
    return refusal(err) ?? { status: "failed", error: describeStorageError(err) };
  }
}

export type RestoreSpaceResult =
  | { status: "restored"; space: Space; spaces: Space[] }
  | SpaceRefusal
  | SpaceFailure;

/** Takes a space out of the deleted list. The record was never changed by the delete, so there is nothing
 *  to rebuild; the stamp is the only difference. */
export async function restoreSpace(id: string): Promise<RestoreSpaceResult> {
  try {
    const index = await changeIndex((current) => {
      const found = current.spaces.find((space) => space.id === id);
      if (!found) throw new UnknownSpace();
      if (found.deletedAt === undefined) return current;
      const { deletedAt: _gone, ...live } = found;
      return indexOf(current.spaces.map((space) => (space.id === id ? live : space)));
    });
    const space = index.spaces.find((candidate) => candidate.id === id);
    if (!space) throw new UnknownSpace();
    return { status: "restored", space, spaces: index.spaces };
  } catch (err) {
    return refusal(err) ?? { status: "failed", error: describeStorageError(err) };
  }
}

export type LoadedSpace = {
  space: Space;
  notes: Note[];
  folders: string[];
  /** What the load had to repair. A switch that quietly shortened a note is the failure this reports. */
  repairs: NoteRepairs;
};

export type LoadSpaceResult = ({ status: "loaded" } & LoadedSpace) | SpaceRefusal | SpaceFailure;

const emptyLoad = (space: Space): LoadedSpace => ({
  space,
  notes: [],
  folders: [],
  repairs: { beyondLimit: 0, ids: 0, titles: 0, duplicates: 0 },
});

/** One space's notebook, read through the same rule a start uses (lib/startup.ts), so opening a space and
 *  starting on one cannot disagree about what the record says. A space whose record was never written is
 *  an empty notebook, not an error: a space is created before anything is in it. */
async function loadRecord(space: Space): Promise<LoadedSpace> {
  const record = await readDoc<{ notes?: unknown; folders?: unknown; rev?: unknown }>(workspaceKey(space.id));
  if (record === null) {
    rememberBase(space.id, { notes: [], folders: [] }, undefined);
    return emptyLoad(space);
  }
  const loaded = loadStoredNotes(record.notes);
  const folders = sanitizeFolders(record.folders);
  // What this tab now believes is on the device. The next write is merged against it, so another tab's
  // change in the meantime is neither lost nor overwritten.
  rememberBase(space.id, { notes: loaded.notes, folders }, typeof record.rev === "number" ? record.rev : undefined);
  return { space, notes: loaded.notes, folders, repairs: loaded.repairs };
}

export async function loadSpace(id: string): Promise<LoadSpaceResult> {
  try {
    const index = await indexNow();
    const space = index.spaces.find((candidate) => candidate.id === id);
    if (!space) return { status: "refused", reason: "That space is not on this device." };
    if (space.deletedAt !== undefined) return { status: "refused", reason: "That space is in the deleted list. Restore it first." };
    return { status: "loaded", ...(await loadRecord(space)) };
  } catch (err) {
    return refusal(err) ?? { status: "failed", error: describeStorageError(err) };
  }
}

/** The id the app should open: the remembered one when it still names a live space, the first live space
 *  otherwise. Never empty while the index lists a live space, and the index always does (the last one
 *  cannot be deleted). */
export async function currentSpaceOf(index: SpacesIndex): Promise<string> {
  let wanted = "";
  try {
    wanted = (await readSettings()).settings.currentSpaceId;
  } catch {
    // A preferences record that cannot be read is not a reason to refuse a notebook.
    wanted = "";
  }
  return resolveSpaceId(index.spaces, wanted);
}

/** Remembers the open space. Never throws: the pointer is a convenience, and a switch that opened the
 *  right notebook is a success even if the device could not record which one it was. */
export async function rememberSpace(id: string): Promise<boolean> {
  try {
    await patchSettings(() => ({ currentSpaceId: id }));
    return true;
  } catch {
    return false;
  }
}

export type SwitchSpaceResult =
  | ({ status: "switched"; remembered: boolean } & LoadedSpace)
  | SpaceRefusal
  | SpaceFailure;

/** What a switch does in the data layer: load the other record, then remember it. Nothing is copied or
 *  moved, so switching is a read and one preference write.
 *
 *  The surface owns the rest of the switch, and the order is not optional (ADR-0024): flush the write
 *  queue and drop the autosave timer first, so a pending edit lands in the space that produced it; clear
 *  the undo history, because its entries hold note ids and whole bodies from the space being left; close
 *  the note that is open, because it is not in the array that is arriving. Only then replace the state. */
export async function switchSpace(id: string): Promise<SwitchSpaceResult> {
  const loaded = await loadSpace(id);
  if (loaded.status !== "loaded") return loaded;
  const remembered = await rememberSpace(id);
  // The mirror follows the space that is open, so an older build opens on the notebook the person is
  // looking at rather than on the one they left. A mirror still waiting to be written belongs to the space
  // being left, so it is dropped: it would otherwise land ten seconds later, over the notebook that is now
  // open.
  cancelMirror();
  await writeMirror(loaded.notes, loaded.folders);
  return { ...loaded, status: "switched", remembered };
}

export type CurrentSpaceResult =
  | ({ status: "ready"; index: SpacesIndex } & LoadedSpace)
  | SpaceRefusal
  | SpaceFailure;

/** The notebook a start should open, with the index it came from so the surface can draw the switcher in
 *  the same breath. */
export async function openCurrentSpace(): Promise<CurrentSpaceResult> {
  try {
    const index = await indexNow();
    const id = await currentSpaceOf(index);
    const space = index.spaces.find((candidate) => candidate.id === id);
    if (!space) return { status: "refused", reason: "This device has no space to open." };
    return { status: "ready", index, ...(await loadRecord(space)) };
  } catch (err) {
    return refusal(err) ?? { status: "failed", error: describeStorageError(err) };
  }
}

/* ------------------------------------------------------------------------------------------------
 * The downgrade mirror.
 *
 * A build without spaces reads the legacy `workspace` record and nothing else. The migration used to
 * delete that record once the notebook was safely in a space, which left an older build opening on an
 * empty page: every note was still here, under a key that build never looks at. So the record is kept as a
 * mirror of the space that is open, and rewritten when that space or its notes change.
 *
 * One space only, the current one. A copy of every space would be a second notebook that can diverge from
 * the first, and the point of the mirror is that an older build sees the notebook it had. The record
 * carries `mirror: true` so a later build can tell it apart from a notebook an older build wrote after the
 * migration: the two are the same shape and different things, and only one of them is safe to migrate from.
 * ---------------------------------------------------------------------------------------------- */

/** The legacy record as this build writes it. `mirror` is this build's own marker; an older build reads
 *  `notes` and `folders` and has no opinion about the rest of the record. */
export type MirrorRecord = Workspace & { mirror?: true };

const isMirrorRecord = (doc: Workspace): boolean => (doc as MirrorRecord).mirror === true;

/** Writes the record an older build reads. Best effort by design: it is a downgrade courtesy, so a storage
 *  failure here must never fail the save, the switch or the start that asked for it. */
export async function writeMirror(notes: Note[], folders: string[]): Promise<boolean> {
  try {
    await writeDoc<MirrorRecord>(WORKSPACE_KEY, { notes, folders, mirror: true });
    return true;
  } catch {
    return false;
  }
}

/** Rewrites the mirror from the space that is open. False when there is nothing to mirror or the write
 *  failed; both are harmless, and the next start tries again. */
export async function mirrorCurrentSpace(): Promise<boolean> {
  cancelMirror();
  try {
    const index = await indexNow();
    const id = await currentSpaceOf(index);
    const doc = await readDoc<Workspace>(workspaceKey(id));
    if (doc === null) return false;
    return await writeMirror(doc.notes, doc.folders);
  } catch {
    return false;
  }
}

/** How long after the last save the mirror is written. Ten seconds is long enough that a burst of typing
 *  writes it once, and short enough that a crash or a closed tab loses at most the last few seconds of a
 *  downgrade view - which is a view an older build reads, not the notes themselves. */
export const MIRROR_DELAY_MS = 10_000;

/** The mirror waiting to be written, and its clock. Module state on purpose: the debounce is per device,
 *  not per space, and the surface saves from one place. */
let mirrorTimer: ReturnType<typeof setTimeout> | null = null;
let pendingMirror: { notes: Note[]; folders: string[] } | null = null;

/** Drops a mirror that has not been written yet, without writing it. Used when the open space changes: the
 *  pending document belongs to the space being left, and writing it later would put that notebook over the
 *  one that is open now. */
export function cancelMirror(): void {
  if (mirrorTimer !== null) {
    clearTimeout(mirrorTimer);
    mirrorTimer = null;
  }
  pendingMirror = null;
}

/** Writes the pending mirror now, if there is one. The timer calls this, and so does the surface on
 *  `pagehide` and on `visibilitychange` to hidden: a tab closed inside the ten seconds still leaves an
 *  older build the notebook it had. Returns false when there was nothing pending or the write failed. */
export async function flushMirror(): Promise<boolean> {
  if (mirrorTimer !== null) {
    clearTimeout(mirrorTimer);
    mirrorTimer = null;
  }
  const doc = pendingMirror;
  pendingMirror = null;
  if (doc === null) return false;
  return await writeMirror(doc.notes, doc.folders);
}

/** Saves a space's notebook. The record is written now; the mirror an older build reads is written ten
 *  seconds after the last save, or immediately by `flushMirror` when the page is going away. Writing both
 *  on every save doubled the bytes of a notebook write, which at a few thousand notes is megabytes per
 *  keystroke burst for a view only an older build ever reads. */
export type SavedNotes = {
  /** What the device holds for this space now: this tab's notes with the other tabs' changes merged in. */
  notes: Note[];
  folders: string[];
  /** True when the merge changed anything about what this tab sent. */
  merged: boolean;
  conflicts: MergeConflict[];
};

/** What this tab last read from, or committed to, each space's record. A write is merged against it. */
type Base = { notes: Note[]; folders: string[]; rev: number | undefined };
const bases = new Map<string, Base>();

function rememberBase(spaceId: string, doc: { notes: Note[]; folders: string[] }, rev: number | undefined): void {
  bases.set(spaceId, { notes: doc.notes, folders: doc.folders, rev });
}

/** After a writer that is not a save (an import) replaced the record, this tab reads the revision that is
 *  there and takes the notebook it wrote as its base, so its next save is an ordinary one. */
export async function adoptRecordAsBase(spaceId: string, doc: { notes: Note[]; folders: string[] }): Promise<void> {
  const record = await readDoc<{ rev?: unknown }>(workspaceKey(spaceId));
  rememberBase(spaceId, doc, typeof record?.rev === "number" ? record.rev : undefined);
}

/** Records a notebook this tab just committed through some other write, at the revision that write made. */
export function adoptCommitted(spaceId: string, doc: { notes: Note[]; folders: string[] }, rev: number | undefined): void {
  rememberBase(spaceId, doc, rev);
}

/** Forgets what this tab knows about a space, so its next write is a plain write. Tests, and a purge. */
export function forgetBases(): void {
  bases.clear();
}

type SpaceRecord = Workspace & { rev?: number };

/** One transaction: read the record as it is now, merge this tab's notebook into it, write the result.
 *
 *  The comparison and the write happen in the same transaction, so what is merged into is what is
 *  overwritten: a note another tab wrote between this tab's read and this tab's write is in `device`, not
 *  lost. The rule is in `lib/merge-notes.ts`. When the revision on the device is the one this tab committed
 *  last, nobody else wrote and the tab's notebook is written as it is, which is what every save did before. */
export async function saveSpaceNotes(
  spaceId: string,
  doc: { notes: Note[]; folders: string[] },
  delayMs: number = MIRROR_DELAY_MS,
): Promise<SavedNotes> {
  const base = bases.get(spaceId);
  let merged = false;
  let conflicts: MergeConflict[] = [];
  // The ordinary save: nobody else wrote since this tab last did. It is queued in the same turn as before
  // (the read and the write share one transaction, so a contested write is rolled back and not applied).
  // A tab that cannot say what revision it is at has to merge, and so does one that was contested.
  if (base && base.rev !== undefined) {
    const direct: SpaceRecord = { notes: doc.notes, folders: doc.folders, rev: base.rev + 1 };
    if ((await writeIfRevision(workspaceKey(spaceId), direct, base.rev)) === "written") {
      rememberBase(spaceId, { notes: direct.notes, folders: direct.folders }, direct.rev);
      scheduleMirror(direct.notes, direct.folders, delayMs);
      return { notes: direct.notes, folders: direct.folders, merged: false, conflicts };
    }
  }
  const written = await updateDoc<SpaceRecord>(workspaceKey(spaceId), (current) => {
    const rev = (typeof current?.rev === "number" ? current.rev : 0) + 1;
    // No record yet, or a tab that never read this space: nothing to merge against, so the write is the
    // tab's notebook, as it always was.
    if (current === null || !base) return { notes: doc.notes, folders: doc.folders, rev };
    if (current.rev !== undefined && current.rev === base.rev) return { notes: doc.notes, folders: doc.folders, rev };
    const device = { notes: loadStoredNotes(current.notes).notes, folders: sanitizeFolders(current.folders) };
    const result = mergeNotebooks(base, doc, device);
    conflicts = result.conflicts;
    merged = result.notes.length !== doc.notes.length || result.notes.some((note, i) => note !== doc.notes[i]) || result.conflicts.length > 0 || result.folders.length !== doc.folders.length || result.folders.some((f, i) => f !== doc.folders[i]);
    return { notes: result.notes, folders: result.folders, rev };
  });
  rememberBase(spaceId, { notes: written.notes, folders: written.folders }, written.rev);
  scheduleMirror(written.notes, written.folders, delayMs);
  return { notes: written.notes, folders: written.folders, merged, conflicts };
}

function scheduleMirror(notes: Note[], folders: string[], delayMs: number): void {
  pendingMirror = { notes, folders };
  if (mirrorTimer !== null) clearTimeout(mirrorTimer);
  mirrorTimer = setTimeout(() => {
    mirrorTimer = null;
    void flushMirror();
  }, delayMs);
}

/** Installs the two listeners that flush the mirror when the page goes away: `pagehide` on the window and
 *  `visibilitychange` on the document when it turns hidden. Returns the function that removes them. A
 *  surface calls this once and forgets about it; a target can be passed for a test. */
export function mirrorOnHide(hosts: { win?: EventTarget; doc?: (EventTarget & { visibilityState?: string }) | null } = {}): () => void {
  const win = hosts.win ?? (typeof window !== "undefined" ? window : undefined);
  const doc = hosts.doc === undefined ? (typeof document !== "undefined" ? document : undefined) : hosts.doc;
  const onHide = () => {
    void flushMirror();
  };
  const onVisibility = () => {
    if (doc?.visibilityState === "hidden") void flushMirror();
  };
  win?.addEventListener("pagehide", onHide);
  doc?.addEventListener("visibilitychange", onVisibility);
  return () => {
    win?.removeEventListener("pagehide", onHide);
    doc?.removeEventListener("visibilitychange", onVisibility);
  };
}
