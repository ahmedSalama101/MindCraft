import type { Note } from "./notes";
import { allFiles, blobToBase64 } from "./attachments";

/** One file, everything in it: notes, folders and the attachment bytes.
 *  Base64 in JSON rather than a zip so a phone needs one file and one tap to restore,
 *  and so backups written before attachments existed still import. */
export type BackupFile = { id: string; name: string; type: string; size: number; data: string };
export type Backup = {
  app: "mindcraft";
  version: 2;
  exported: string;
  notes: Note[];
  folders: string[];
  files: BackupFile[];
};

export const BACKUP_VERSION = 2;

export async function buildBackup(notes: Note[], folders: string[]): Promise<{ blob: Blob; fileCount: number; bytes: number }> {
  const stored = await allFiles();
  const files: BackupFile[] = [];
  let bytes = 0;
  for (const f of stored) {
    const data = await blobToBase64(f.blob);
    bytes += f.blob.size;
    files.push({ id: f.id, name: f.name, type: f.type, size: f.blob.size, data });
  }
  const backup: Backup = {
    app: "mindcraft",
    version: BACKUP_VERSION,
    exported: new Date().toISOString(),
    notes,
    folders,
    files,
  };
  const blob = new Blob([JSON.stringify(backup)], { type: "application/json" });
  return { blob, fileCount: files.length, bytes };
}
