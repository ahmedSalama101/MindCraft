import { expect, type Locator, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";

/** A note exactly as the app stores it. `deletedAt` only exists on builds that have a trash. */
export type StoredNote = {
  id: string;
  title: string;
  folder: string;
  content: string;
  created: number;
  updated: number;
  deletedAt?: number;
};

export type StoredWorkspace = { notes: StoredNote[]; folders: string[] };

export type BackupJson = {
  app: string;
  version: number;
  exported: string;
  notes: StoredNote[];
  folders: string[];
  files: { id: string; name: string; type: string; data: string }[];
  /** Version 4 and later. A version 1-3 file has no preferences in it. */
  settings?: { theme?: string; [field: string]: unknown };
};

const DB_NAME = "mindcraft";

/**
 * The workspace as it is on the device, read straight out of IndexedDB.
 *
 * The page is evidence of what the app *thinks* it saved; this is evidence of what it actually saved.
 * Every flow that claims data survived ends here, because the defect this suite exists to catch is a
 * note that looks saved and is not: on screen, gone from the database.
 *
 * The upgrade handler mirrors the app's own schema so that reading here can never leave behind a
 * database the app cannot open.
 */
export async function readWorkspace(page: Page): Promise<StoredWorkspace> {
  return page.evaluate(async (dbName: string): Promise<StoredWorkspace> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onupgradeneeded = () => {
        const opened = request.result;
        if (!opened.objectStoreNames.contains("docs")) opened.createObjectStore("docs", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<StoredWorkspace>((resolve, reject) => {
        const tx = db.transaction("docs", "readonly");
        const get = tx.objectStore("docs").get("workspace");
        get.onsuccess = () => {
          const value = (get.result as { value?: StoredWorkspace } | undefined)?.value;
          resolve(value ?? { notes: [], folders: [] });
        };
        get.onerror = () => reject(get.error);
      });
    } finally {
      db.close();
    }
  }, DB_NAME);
}

/** Waits until the workspace committed to the device satisfies `predicate`.
 *
 *  The app debounces its writes by 250ms, so a change made in the UI is not on the device the instant
 *  the click returns. Polling the database is also stricter than waiting for the "Saved" label: the
 *  label is the app's own claim, the database is the fact. */
export async function waitForWorkspace(
  page: Page,
  predicate: (workspace: StoredWorkspace) => boolean,
  description: string,
): Promise<void> {
  await expect
    .poll(async () => predicate(await readWorkspace(page)), {
      message: `expected the device to hold: ${description}`,
      timeout: 10_000,
    })
    .toBe(true);
}

export type DialogLog = {
  /** Every dialog message the page raised, in order. */
  messages: string[];
  /** Answers for the next dialogs, in order. Anything unplanned is accepted. */
  plan: (...accepts: boolean[]) => void;
};

/**
 * Answers browser dialogs so a test never hangs on one, and records what was asked.
 *
 * The app confirms destructive actions with window.confirm, so the questions themselves are part of
 * the behaviour under test: a purge guarded by two questions must be tested by answering them
 * separately.
 */
export function scriptDialogs(page: Page): DialogLog {
  const messages: string[] = [];
  const queue: boolean[] = [];
  page.on("dialog", async (dialog) => {
    messages.push(dialog.message());
    const planned = queue.shift();
    const accept = planned === undefined ? true : planned;
    try {
      await (accept ? dialog.accept() : dialog.dismiss());
    } catch {
      // the page navigated away while the dialog was open; there is nothing left to answer
    }
  });
  return {
    messages,
    plan: (...accepts: boolean[]) => {
      queue.push(...accepts);
    },
  };
}

/** Waits for at least `atLeast` dialogs, so a confirm is never raced. */
export async function waitForDialogs(dialogs: DialogLog, atLeast: number): Promise<void> {
  await expect
    .poll(() => dialogs.messages.length, { message: "expected the app to ask its question", timeout: 10_000 })
    .toBeGreaterThanOrEqual(atLeast);
}

export async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  // The whole UI is behind the first IndexedDB read, so this button is proof the app is ready.
  await expect(page.getByRole("button", { name: "New note", exact: true })).toBeVisible();
}

export async function reloadApp(page: Page): Promise<void> {
  await page.reload();
  await expect(page.getByRole("button", { name: "New note", exact: true })).toBeVisible();
}

export async function goToSection(page: Page, label: string): Promise<void> {
  await page.getByRole("navigation").getByRole("button", { name: new RegExp(label) }).click();
}

export function noteRow(page: Page, title: string): Locator {
  return page.getByRole("button", { name: title, exact: true });
}

/**
 * Creates a note through the same two controls a person uses: the + Note button and the title field.
 *
 * `expectRow: false` is for the phone layout, where the sidebar (and so the note list) is hidden while
 * a note is open: there is no row to see until the editor is closed.
 */
export async function newNote(
  page: Page,
  title: string,
  content: string,
  options: { expectRow?: boolean } = {},
): Promise<void> {
  await page.getByRole("button", { name: "New note", exact: true }).click();
  const titleField = page.getByLabel("Note title");
  await expect(titleField).toBeVisible();
  await titleField.fill(title);
  await titleField.press("Enter");
  if (options.expectRow !== false) await expect(noteRow(page, title)).toBeVisible();
  const body = page.getByPlaceholder(/Start writing/);
  await body.fill(content);
  await waitForWorkspace(
    page,
    (workspace) => workspace.notes.some((note) => note.title === title && note.content === content),
    `note "${title}" with the text it was given`,
  );
}

export async function openNote(page: Page, title: string): Promise<Locator> {
  await noteRow(page, title).first().click();
  const body = page.getByPlaceholder(/Start writing/);
  await expect(body).toBeVisible();
  return body;
}

/** The editor's ⋯ menu, where delete and download live. */
export async function openEditorMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More", exact: true }).click();
}

/** Exports from the More tab and returns the file the browser actually wrote. */
export async function exportBackup(page: Page): Promise<{ path: string; filename: string; backup: BackupJson }> {
  await goToSection(page, "More");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export backup (.json)" }).click(),
  ]);
  const path = await download.path();
  expect(path, "the export must produce a file, not just a click").toBeTruthy();
  const filename = download.suggestedFilename();
  expect(filename).toMatch(/^mindcraft-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const backup = JSON.parse(await readFile(path as string, "utf8")) as BackupJson;
  return { path: path as string, filename, backup };
}

/** Imports a file through the More tab's file picker and returns the report the app showed. */
export async function importBackup(page: Page, dialogs: DialogLog, filePath: string): Promise<string> {
  await goToSection(page, "More");
  const before = dialogs.messages.length;
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import backup or .md file" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles(filePath);
  await expect
    .poll(() => dialogs.messages.length, { message: "the import must finish with its report", timeout: 20_000 })
    .toBeGreaterThan(before);
  return dialogs.messages[dialogs.messages.length - 1];
}

let sequence = 0;

/** A title unique to this run, so a leftover note from another test can never satisfy an assertion. */
export function uniqueTitle(prefix: string): string {
  sequence += 1;
  return `${prefix} ${Date.now().toString(36)}-${sequence}`;
}

/** An attachment as the device holds it. `bytes` is base64 so two devices can be compared exactly. */
export type StoredFile = { id: string; name: string; type: string; size: number; bytes: string };

/**
 * The attachment bytes as they are on the device, from their own IndexedDB database
 * (`mindcraft-files`). A note only ever stores `attach:<id>`; the bytes are a separate store, and a
 * backup that loses them leaves a note full of broken references.
 */
export async function readStoredFiles(page: Page): Promise<StoredFile[]> {
  return page.evaluate(async (): Promise<StoredFile[]> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft-files", 1);
      request.onupgradeneeded = () => {
        const opened = request.result;
        if (!opened.objectStoreNames.contains("files")) opened.createObjectStore("files", { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const rows = await new Promise<{ id: string; name: string; type: string; size: number; blob: Blob }[]>((resolve, reject) => {
        const tx = db.transaction("files", "readonly");
        const get = tx.objectStore("files").getAll();
        get.onsuccess = () => resolve(get.result as { id: string; name: string; type: string; size: number; blob: Blob }[]);
        get.onerror = () => reject(get.error);
      });
      return await Promise.all(
        rows.map(async (row) => {
          const bytes = new Uint8Array(await row.blob.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          return { id: row.id, name: row.name, type: row.type, size: row.size, bytes: btoa(binary) };
        }),
      );
    } finally {
      db.close();
    }
  });
}

/** Attaches a file through the editor's paperclip and returns the id the note now references. */
export async function attachFile(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<string> {
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach file" }).first().click();
  const chooser = await chooserPromise;
  await chooser.setFiles(file);
  const body = page.getByPlaceholder(/Start writing/);
  let id = "";
  await expect
    .poll(
      async () => {
        const match = /attach:([a-z0-9]+)/i.exec(await body.inputValue());
        id = match?.[1] ?? "";
        return id;
      },
      { message: "the note must reference the file it was given", timeout: 10_000 },
    )
    .not.toBe("");
  return id;
}
