import type { MigrationOutcome } from "./migrate";
import { type Note, migrateBrand, sanitizeFolders, sanitizeNotes } from "./notes";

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
  | { status: "loaded"; notes: Note[]; folders: string[] }
  | { status: "empty" }
  | { status: "failed"; error: string };

export async function decideStartup(deps: StartupDeps): Promise<StartupResult> {
  let migrationFailed: string | null = null;
  try {
    const outcome = await deps.migrate();
    if (outcome.status === "failed") migrationFailed = outcome.error;
    else if ("notes" in outcome && outcome.notes) {
      return { status: "loaded", notes: migrateBrand(sanitizeNotes(outcome.notes)), folders: sanitizeFolders(outcome.folders) };
    }
  } catch (err) {
    migrationFailed = err instanceof Error ? err.message : String(err);
  }

  try {
    const doc = await deps.read();
    if (doc) return { status: "loaded", notes: migrateBrand(sanitizeNotes(doc.notes)), folders: sanitizeFolders(doc.folders) };
  } catch (err) {
    // the read failed: the store may hold anything, so nothing may be written over it
    const message = err instanceof Error ? err.message : String(err);
    return { status: "failed", error: migrationFailed ? `${migrationFailed}; ${message}` : message };
  }

  if (migrationFailed) return { status: "failed", error: migrationFailed };
  return { status: "empty" };
}
