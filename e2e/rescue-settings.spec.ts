import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { openApp, reloadApp, scriptDialogs, waitForDialogs } from "./helpers";

/**
 * The rescue section in Settings: the way out of a device that will not open.
 *
 * Three states are driven here, and each one is a real device rather than a mock: two copies that disagree,
 * a list of notebooks that does not validate, and a copy a rescue already kept. The last one is checked
 * after a reload, because the point of it is that it survives one.
 *
 * The pictures this spec takes are in /tmp/shots/rescue; they are for a person to look at, not a baseline.
 */
const NOW = Date.parse("2026-12-01T10:00:00Z");
const SHOTS = "/tmp/shots/rescue";

type Note = { id: string; title: string; folder: string; content: string; created: number; updated: number };

const note = (id: string, title: string, folder = ""): Note => ({
  id,
  title,
  folder,
  content: `# ${title}\n\n${title} body.\n`,
  created: NOW - 5 * 86_400_000,
  updated: NOW - 86_400_000,
});

/** Writes records straight into the device's docs store, before the app reads them. */
async function seedDocs(page: Page, records: Record<string, unknown>): Promise<void> {
  await page.evaluate(async (records) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("docs", "readwrite");
      for (const [key, value] of Object.entries(records)) tx.objectStore("docs").put({ key, value });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, records);
}

async function readDocs(page: Page, keys: string[]): Promise<Record<string, unknown>> {
  return page.evaluate(async (keys) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = (key: string) =>
      new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction("docs", "readonly");
        const get = tx.objectStore("docs").get(key);
        get.onsuccess = () => resolve((get.result as { value?: unknown } | undefined)?.value);
        get.onerror = () => reject(get.error);
      });
    const out: Record<string, unknown> = {};
    for (const key of keys) out[key] = await read(key);
    db.close();
    return out;
  }, keys);
}

async function allKeys(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const keys = await new Promise<IDBValidKey[]>((resolve, reject) => {
      const tx = db.transaction("docs", "readonly");
      const get = tx.objectStore("docs").getAllKeys();
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return keys.map(String);
  });
}

async function openSettings(page: Page): Promise<void> {
  await page.getByRole("button", { name: "Settings", exact: true }).first().click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
}

async function steady(page: Page): Promise<void> {
  // Tall enough for the whole section in one picture: the section is taller than a laptop viewport.
  await page.setViewportSize({ width: 1280, height: 2400 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" });
}

async function shot(page: Page, name: string): Promise<void> {
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** The section lives below Backup, so a picture of the top of Settings proves nothing. `anchor` is scrolled
 *  to the top of the pane first: the rescue heading where there is one, "This device" on a healthy device,
 *  which is the row the section would have sat above. */
async function shotAt(page: Page, name: string, anchor: "Rescue" | "This device"): Promise<void> {
  const target = page.getByRole("heading", { name: anchor, exact: true });
  await target.scrollIntoViewIfNeeded();
  await shot(page, name);
}

const spaceIndex = (ids: { id: string; name: string }[]) => ({
  spaces: ids.map((space) => ({ ...space, created: NOW - 9 * 86_400_000 })),
  schemaVersion: 1,
});

test("a device that opens shows no rescue section", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await openSettings(page);
  await expect(page.getByRole("heading", { name: "Rescue" })).toHaveCount(0);
  await shotAt(page, "00-healthy-settings", "This device");
});

test("two copies that disagree: both are described, a file can be taken, and the one not opened is kept", async ({ page }) => {
  const dialogs = scriptDialogs(page);
  await steady(page);
  await openApp(page);
  await seedDocs(page, {
    spaces: spaceIndex([{ id: "one", name: "Home" }]),
    "workspace:one": { notes: [note("aaaaaaa1", "Project plan", "Work"), note("aaaaaaa2", "Reading list")], folders: ["Work"] },
    workspace: { notes: [note("bbbbbbb1", "Old ideas")], folders: [] },
  });
  await reloadApp(page);
  await openSettings(page);

  await expect(page.getByRole("heading", { name: "Rescue" })).toBeVisible();
  // Both copies, with the numbers a person recognises their own notes by.
  await expect(page.getByText("Home", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("The notebook from before spaces", { exact: true }).first()).toBeVisible();
  await expect(page.getByText(/in a space · 2 notes/)).toBeVisible();
  await expect(page.getByText(/from before spaces · 1 note/)).toBeVisible();
  await expect(page.getByText("Project plan · Reading list")).toBeVisible();
  await expect(page.getByText("Old ideas", { exact: true }).first()).toBeVisible();
  // Nothing can be opened before one is chosen.
  await expect(page.getByRole("button", { name: "Choose the copy to open" })).toBeDisabled();
  await shotAt(page, "01-conflict", "Rescue");

  // A file first: the download is a complete backup of that copy.
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download a copy (.json)" }).first().click(),
  ]);
  expect(download.suggestedFilename()).toMatch(/^mindcraft-rescue-Home-\d+\.json$/);
  const path = await download.path();
  const text = await (await import("node:fs/promises")).readFile(path, "utf8");
  const backup = JSON.parse(text) as { notes: { title: string }[] };
  expect(backup.notes.map((n) => n.title)).toEqual(["Project plan", "Reading list"]);

  // Then the choice, and the copy that loses stays on the device byte for byte.
  await page.getByLabel("Open this one").first().check();
  await expect(page.getByRole("button", { name: "Open “Home”" })).toBeEnabled();
  await page.getByRole("button", { name: "Open “Home”" }).click();
  const openQuestion = page.getByRole("dialog", { name: "Open “Home” from now on?" });
  await expect(openQuestion).toBeVisible();
  expect(await openQuestion.textContent()).toContain("“The notebook from before spaces” will stay on this device as a saved copy, not deleted");
  await openQuestion.getByRole("button", { name: "Open this one" }).click();
  // The app reloads on a choice, so this waits across the navigation: the chosen notebook is the one open.
  await expect(page.getByText("Project plan", { exact: true }).first()).toBeVisible({ timeout: 15_000 });
  const mirror = (await readDocs(page, ["workspace"])).workspace as { notes: Note[]; mirror?: true };
  expect(mirror.mirror).toBe(true);
  expect(mirror.notes.map((n) => n.title)).toEqual(["Project plan", "Reading list"]);

  // The losing copy is an archive record holding what was there, and the app opens the chosen one.
  const keys = await allKeys(page);
  const archiveKey = keys.find((key) => key.startsWith("archive:") && key.endsWith(":workspace"));
  expect(archiveKey, `keys: ${keys.join(", ")}`).toBeTruthy();
  const archived = (await readDocs(page, [archiveKey as string]))[archiveKey as string] as { notes: Note[] };
  expect(archived.notes.map((n) => n.title)).toEqual(["Old ideas"]);

  // And after a reload the kept copy is still on screen, which is the whole promise of keeping it.
  await openSettings(page);
  await expect(page.getByText("Saved copies", { exact: true })).toBeVisible();
  await expect(page.getByText(/The notebook from before spaces · 1 note · saved/)).toBeVisible();
  await shotAt(page, "02-saved-copy", "Rescue");
});

test("a damaged list: the notebooks can be downloaded, and the list rebuilt without merging anything", async ({ page }) => {
  const dialogs = scriptDialogs(page);
  await steady(page);
  await openApp(page);
  await seedDocs(page, {
    spaces: { spaces: "not a list", schemaVersion: 1 },
    "workspace:one": { notes: [note("ccccccc1", "Client brief", "Work")], folders: [] },
    workspace: { notes: [note("ddddddd1", "Old notes")], folders: [] },
  });
  await reloadApp(page);
  await openSettings(page);

  await expect(page.getByRole("heading", { name: "Rescue" })).toBeVisible();
  // The banner and the section say the same sentence, so the first one is the one on top.
  await expect(page.getByText(/The notebook list is damaged/).first()).toBeVisible();
  await expect(page.getByRole("alert").filter({ hasText: "The notebook list is damaged" })).toBeVisible();
  await expect(page.getByText(/2 notebooks are still on this device/)).toBeVisible();
  // The date is a word away from its label, not glued to it: the space is part of what a person reads.
  await expect(page.getByText(/1 note · last changed \w+ \d+/).first()).toBeVisible();
  // No choice is offered while the list is damaged: a choice is refused in that state.
  await expect(page.getByLabel("Open this one")).toHaveCount(0);
  await shotAt(page, "03-damaged-list", "Rescue");
  // The record's own words are behind a click, not the first thing on screen.
  await expect(page.getByText("spaces is not a list")).toBeHidden();
  await page.getByText("Details", { exact: true }).click();
  await expect(page.getByText("spaces is not a list")).toBeVisible();

  await page.getByRole("button", { name: "Rebuild the list" }).click();
  const rebuildQuestion = page.getByRole("dialog", { name: "Rebuild the list of notebooks?" });
  await expect(rebuildQuestion).toBeVisible();
  expect(await rebuildQuestion.textContent()).toContain("Rebuild the list of notebooks from the 2 notebooks on this device");
  await rebuildQuestion.getByRole("button", { name: "Rebuild the list" }).click();
  // The rebuilt list holds every notebook on the device, and the damaged one is archived, not deleted.
  await expect.poll(async () => (await readDocs(page, ["spaces"])).spaces, { message: "the list is rebuilt", timeout: 10_000 }).toMatchObject({
    schemaVersion: 1,
    spaces: [{ id: "one", name: "Recovered" }, { name: "The notebook from before spaces" }],
  });
  // The rebuild reloads, and a read taken while the document is being replaced fails with a destroyed
  // context rather than with anything about the device: wait for the app to be back before reading.
  await expect(page.getByRole("button", { name: "Settings", exact: true }).first()).toBeVisible({ timeout: 15_000 });
  const keys = await allKeys(page);
  expect(keys.some((key) => key.startsWith("archive:") && key.endsWith(":spaces")), `keys: ${keys.join(", ")}`).toBe(true);
  // Nothing was merged: the old notebook is a space of its own.
  const index = (await readDocs(page, ["spaces"])).spaces as { spaces: { id: string }[] };
  expect(index.spaces).toHaveLength(2);
  for (const space of index.spaces) {
    const doc = (await readDocs(page, [`workspace:${space.id}`]))[`workspace:${space.id}`] as { notes: Note[] } | null;
    expect(doc?.notes.length, `workspace:${space.id}`).toBe(1);
  }
});

test("a start that could not read the device points at Settings, where the way out is", async ({ page }) => {
  await steady(page);
  await openApp(page);
  // The same failure persistence-failure.spec.ts drives: every read of the notebook throws, which is what a
  // browser refusing storage looks like from inside the app.
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.get as (...args: unknown[]) => IDBRequest;
    IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: unknown[]) {
      if (this.transaction?.db?.name === "mindcraft" && sessionStorage.getItem("e2e:fail-reads") === "1") {
        throw new DOMException("The database is being read while it is unavailable.", "InvalidStateError");
      }
      return original.apply(this, args);
    } as typeof IDBObjectStore.prototype.get;
  });
  await page.evaluate(() => sessionStorage.setItem("e2e:fail-reads", "1"));
  await page.reload();
  await expect(page.getByRole("alert").filter({ hasText: "Storage problem" })).toBeVisible();
  await shot(page, "04-failed-start-banner");

  // Retry does the same thing again, so the banner also says where the way out is.
  await page.getByRole("alert").getByRole("button", { name: "What now?" }).click();
  await expect(page.getByRole("heading", { name: "Settings", exact: true })).toBeVisible();
  // The section is on screen even here: the device cannot be read, and that is said rather than hidden.
  await expect(page.getByRole("heading", { name: "Rescue" })).toBeVisible();
  // The section says what the app says about this device everywhere else, rather than the browser's own
  // words: describeStorageError maps the refusal once, and the banner above carries the same sentence. The
  // browser's string is not something a person acts on, which is the same reason the damaged list's raw
  // validator lines live behind Details.
  await expect(page.getByText(/This browser is blocking storage for MindCraft/).first()).toBeVisible();
  await shotAt(page, "05-rescue-unreadable", "Rescue");
  await page.evaluate(() => sessionStorage.removeItem("e2e:fail-reads"));
});
