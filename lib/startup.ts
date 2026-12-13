import type { MigrationOutcome } from "./migrate";
import { type Note, type NoteRepairs, migrateBrand, sanitizeFolders, sanitizeNotesWithReport } from "./notes";
import { migrateWelcomeColour } from "./note-colour";

/** What the app may do at startup, decided before anything is written.
 *
 *  A failed read is a failed start, not a fresh install. Seeding the welcome notes on a read failure is
 *  how a storage hiccup turns into "his notes are gone": the seed becomes the in-memory workspace, and
 *  the next save writes it over the stored document. So this returns "failed" and the caller refuses to
 *  write; only a store that was read successfully and found empty may be seeded. */
export type Workspace = { notes: Note[]; folders: string[] };

export type StartupDeps = {
  migrate: () => Promise<MigrationOutcome>;
  read: () => Promise<{ notes: unknown; folders: unknown } | null>;
};

export type StartupResult =
  | { status: "loaded"; notes: Note[]; folders: string[]; repairs: NoteRepairs }
  | { status: "empty" }
  | { status: "failed"; error: string };

/** A load keeps every stored record. The limit, an unusable id and a missing title are reasons not to
 *  create a note, not reasons to drop one that already exists: dropping here is silent, and the next
 *  autosave writes the shorter list over the stored document. What had to be repaired is reported so the
 *  app can say so instead of quietly changing what the person saved.
 *
 *  Exported because a space is loaded through exactly this rule: switching to a space and starting on one
 *  must not be two different readings of the same record (lib/spaces.ts). */
export const loadStoredNotes = (raw: unknown): { notes: Note[]; repairs: NoteRepairs } => {
  const report = sanitizeNotesWithReport(raw, { repairBrokenRecords: true });
  return { notes: migrateWelcomeColour(migrateBrand(report.notes)), repairs: report.repairs };
};

export async function decideStartup(deps: StartupDeps): Promise<StartupResult> {
  let migrationFailed: string | null = null;
  try {
    const outcome = await deps.migrate();
    if (outcome.status === "failed") migrationFailed = outcome.error;
    else if ("notes" in outcome && outcome.notes) {
      return { status: "loaded", ...loadStoredNotes(outcome.notes), folders: sanitizeFolders(outcome.folders) };
    }
  } catch (err) {
    migrationFailed = err instanceof Error ? err.message : String(err);
  }

  try {
    const doc = await deps.read();
    if (doc) return { status: "loaded", ...loadStoredNotes(doc.notes), folders: sanitizeFolders(doc.folders) };
  } catch (err) {
    // the read failed: the store may hold anything, so nothing may be written over it
    const message = err instanceof Error ? err.message : String(err);
    return { status: "failed", error: migrationFailed ? `${migrationFailed}; ${message}` : message };
  }

  if (migrationFailed) return { status: "failed", error: migrationFailed };
  return { status: "empty" };
}
