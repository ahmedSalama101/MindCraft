import { SETTINGS_SCHEMA_VERSION } from "../lib/settings";
import { expect, test, type Page } from "@playwright/test";
import { exportBackup, goToSection, importBackup, newNote, openApp, openNote, reloadApp, scriptDialogs, uniqueTitle } from "./helpers";

/**
 * Rebinding a shortcut, end to end. The claims: the new chord runs the command and the old one stops,
 * the choice survives a reload and travels in a backup, a chord that belongs to something else is refused
 * with the owner named, recording a chord never runs what the chord does today, and Reset brings the
 * default back.
 */
const paletteInput = (page: import("@playwright/test").Page) => page.getByPlaceholder("Search notes or run a command");

async function rebind(page: import("@playwright/test").Page, title: string, chord: string) {
  await page.getByRole("button", { name: `Change shortcut for ${title}` }).click();
  await expect(page.getByRole("button", { name: `Cancel changing shortcut for ${title}` })).toBeVisible();
  await page.keyboard.press(chord);
}

const problemOf = (page: import("@playwright/test").Page) => page.getByRole("list", { name: "Keyboard shortcuts" }).getByRole("alert");
const shortcutOf = (page: import("@playwright/test").Page, command: string) => page.locator(`kbd[data-command="${command}"]`);

test.describe("keyboard shortcuts", () => {
  test("a new chord runs the command, the old one stops, and it survives a reload", async ({ page }) => {
    await openApp(page);
    await goToSection(page, "More");
    await rebind(page, "Command palette", "Control+Alt+KeyP");
    await expect(shortcutOf(page, "palette.toggle")).toHaveText("Alt Cmd/Ctrl P");

    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+KeyK");
    await expect(paletteInput(page), "the old chord must stop working").toHaveCount(0);
    await page.keyboard.press("Control+Alt+KeyP");
    await expect(paletteInput(page), "the new chord opens the palette").toBeVisible();
    await page.keyboard.press("Escape");
    await expect(paletteInput(page)).toHaveCount(0);

    await reloadApp(page);
    await page.keyboard.press("Control+Alt+KeyP");
    await expect(paletteInput(page), "the choice is still there after a reload").toBeVisible();
    await page.keyboard.press("Escape");
    await page.keyboard.press("Control+KeyK");
    await expect(paletteInput(page)).toHaveCount(0);
  });

  test("Reset brings the default back", async ({ page }) => {
    await openApp(page);
    await goToSection(page, "More");
    await rebind(page, "Command palette", "Control+Alt+KeyP");
    await expect(shortcutOf(page, "palette.toggle")).toHaveText("Alt Cmd/Ctrl P");
    await page.getByRole("button", { name: /Reset shortcut for Command palette/ }).click();
    await expect(shortcutOf(page, "palette.toggle")).toHaveText("Cmd/Ctrl K");
    await expect(page.getByRole("button", { name: /Reset shortcut for Command palette/ })).toHaveCount(0);
    await page.locator("body").click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Control+KeyK");
    await expect(paletteInput(page)).toBeVisible();
  });

  test("a chord that belongs to another command is refused, and the owner is named", async ({ page }) => {
    await openApp(page);
    await goToSection(page, "More");
    await rebind(page, "Find in note", "Control+KeyK");
    await expect(problemOf(page).filter({ hasText: "Command palette" })).toBeVisible();
    await expect(paletteInput(page), "recording a chord must not run what the chord does today").toHaveCount(0);
    // Still listening: a free chord is accepted next.
    await page.keyboard.press("Control+Alt+KeyG");
    await expect(shortcutOf(page, "find.open")).toHaveText("Alt Cmd/Ctrl G");
    await expect(problemOf(page)).toHaveCount(0);
  });

  test("a bare key, a copy chord and Escape are not accepted", async ({ page }) => {
    await openApp(page);
    await goToSection(page, "More");
    await page.getByRole("button", { name: "Change shortcut for Undo" }).click();
    await page.keyboard.press("KeyJ");
    await expect(problemOf(page)).toContainText("Ctrl/Cmd or Alt");
    await page.keyboard.press("Control+KeyC");
    await expect(problemOf(page)).toContainText("copy and paste");
    await page.keyboard.press("Escape");
    await expect(problemOf(page)).toHaveCount(0);
    await expect(shortcutOf(page, "edit.undo")).toHaveText("Cmd/Ctrl Z");
  });

  test("a rebound find chord opens the find bar in the editor", async ({ page }) => {
    await openApp(page);
    const title = uniqueTitle("Shortcut note");
    await newNote(page, title, "alpha beta gamma");
    await goToSection(page, "More");
    await rebind(page, "Find in note", "Control+Alt+KeyG");
    await goToSection(page, "Notes");
    const body = await openNote(page, title);
    await body.click();
    await page.keyboard.press("Control+KeyF");
    await expect(page.getByRole("search", { name: "Find and replace" }), "the default chord no longer opens find").toHaveCount(0);
    await page.keyboard.press("Control+Alt+KeyG");
    await expect(page.getByRole("search", { name: "Find and replace" })).toBeVisible();
  });

  test("a backup carries the shortcuts, and restoring it repaints them without a reload", async ({ page }) => {
    await openApp(page);
    const dialogs = scriptDialogs(page);
    await goToSection(page, "More");
    await rebind(page, "Command palette", "Control+Alt+KeyP");
    await expect(shortcutOf(page, "palette.toggle")).toHaveText("Alt Cmd/Ctrl P");
    const { path } = await exportBackup(page);
    await goToSection(page, "More");
    await page.getByRole("button", { name: /Reset shortcut for Command palette/ }).click();
    await expect(shortcutOf(page, "palette.toggle")).toHaveText("Cmd/Ctrl K");
    await importBackup(page, dialogs, path);
    await goToSection(page, "More");
    await expect(shortcutOf(page, "palette.toggle")).toHaveText("Alt Cmd/Ctrl P");
  });
});

/** Writes the shortcuts straight into the settings record, the way a restored backup or an older build
 *  leaves them, then reloads so the app reads them. */
async function storeHotkeys(page: Page, hotkeys: Record<string, string>) {
  await page.evaluate(async ([stored, SETTINGS_SCHEMA_VERSION]) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("mindcraft");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction("settings", "readwrite");
      // The current schema, so this tests what its name promises - a shortcut that is readable but not
      // allowed - rather than quietly also testing the upgrade from the previous one.
      tx.objectStore("settings").put({ key: "prefs", value: { schemaVersion: SETTINGS_SCHEMA_VERSION, rev: 1, hotkeys: stored } });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, [hotkeys, SETTINGS_SCHEMA_VERSION] as const);
  await reloadApp(page);
}

const storedHotkeys = (page: Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("mindcraft");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const row = await new Promise<{ value?: { hotkeys?: Record<string, string> } } | undefined>((resolve, reject) => {
      const get = db.transaction("settings", "readonly").objectStore("settings").get("prefs");
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return row?.value?.hotkeys ?? {};
  });

test.describe("a saved shortcut that is readable but not allowed", () => {
  test("is reported on its row, the default applies, and Reset clears it from the record", async ({ page }) => {
    await openApp(page);
    await storeHotkeys(page, { "edit.undo": "Mod+K" });
    await goToSection(page, "More");
    await expect(shortcutOf(page, "edit.undo"), "the default is in force").toHaveText("Cmd/Ctrl Z");
    await expect(problemOf(page).filter({ hasText: "Command palette" }), "the row says why the saved shortcut was not used").toBeVisible();
    await expect(page.getByRole("button", { name: /Reset shortcut for Undo/ })).toBeVisible();
    expect(await storedHotkeys(page), "nothing has rewritten the record yet").toEqual({ "edit.undo": "Mod+K" });

    await page.getByRole("button", { name: /Reset shortcut for Undo/ }).click();
    await expect(problemOf(page)).toHaveCount(0);
    await expect(page.getByRole("button", { name: /Reset shortcut for Undo/ })).toHaveCount(0);
    await expect.poll(() => storedHotkeys(page), { message: "the bad value is gone from the record" }).toEqual({});
    await reloadApp(page);
    await goToSection(page, "More");
    await expect(problemOf(page)).toHaveCount(0);
  });
});

// The redesign removed the shortcut chip buttons and their toolbar entirely.
// The writing-island layout and interaction coverage lives in writing-island.spec.ts.
