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
  SPACES_KEY,
  WORKSPACE_KEY,
  deleteDoc,
  describeStorageError,
  docKeys,
  readDoc,
  updateDoc,
  writeDoc,
  workspaceKey,
} from "./store";
import type { Workspace } from "./store";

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

const sameNotebook = (a: Workspace, b: Workspace) => canonical(a) === canonical(b);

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

    if (legacy !== null) {
      // The old notebook is still here, so either the copy never ran or it was never proven. Both are
      // finished the same way, into the first space, which is the id the index has held since the first run.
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
      await deleteDoc(WORKSPACE_KEY);
      migrated = true;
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
