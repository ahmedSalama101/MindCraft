import { expect, test } from "@playwright/test";
import { exportBackup, goToSection, importBackup, openApp, reloadApp, scriptDialogs, waitForWorkspace } from "./helpers";

/**
 * The preferences, end to end: they survive a reload, they are painted before the app is, a record the app
 * cannot read does not stop it from opening, and a backup carries them to another device.
 *
 * ADR-0012 amendment 1 is the decision. The three claims this file exists to keep true:
 *  - a corrupt preference never blocks the app, it is reported in Settings and the defaults apply;
 *  - the record in IndexedDB is the source of truth and the mirror is rewritten from it, so a stale
 *    mirror can only ever be one frame of the wrong colour;
 *  - the preferences travel in the backup, and a backup without them restores them at the defaults.
 */
const isLight = (page: import("@playwright/test").Page) =>
  page.evaluate(() => document.documentElement.classList.contains("light"));

/** Writes a preferences record straight into the store, as a device that ran a broken build would have. */
async function writeRawPreferences(page: import("@playwright/test").Page, value: unknown) {
  await page.evaluate(async (record) => {
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open("mindcraft");
      open.onsuccess = () => {
        const db = open.result;
        const tx = db.transaction("settings", "readwrite");
        tx.objectStore("settings").put({ key: "prefs", value: record });
        tx.oncomplete = () => { db.close(); resolve(); };
        tx.onerror = () => { db.close(); reject(tx.error); };
      };
      open.onerror = () => reject(open.error);
    });
  }, value);
}

test.describe("preferences", () => {
  test("System follows the device, and an explicit choice stops following it", async ({ page }) => {
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the seeded notes committed to the device");
    await goToSection(page, "More");

    // The device is light to begin with, so the app is dark until the choice says otherwise.
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("button", { name: "System", exact: true }).click();
    await expect.poll(() => isLight(page), { message: "System has to take the device's answer" }).toBe(true);

    // And it keeps following while the app is open, without a reload.
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => isLight(page), { message: "the device switching to dark has to repaint" }).toBe(false);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => isLight(page), { message: "and back to light" }).toBe(true);

    // An explicit choice is a choice: the device changing must not override it.
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect.poll(() => isLight(page)).toBe(false);
    await page.emulateMedia({ colorScheme: "light" });
    await expect.poll(() => isLight(page), { message: "Dark stays dark whatever the device says" }).toBe(false);

    // The choice is a preference like any other, so it survives a reload.
    await page.getByRole("button", { name: "System", exact: true }).click();
    await expect.poll(() => isLight(page)).toBe(true);
    await page.emulateMedia({ colorScheme: "dark" });
    await expect.poll(() => isLight(page)).toBe(false);
    await reloadApp(page);
    await expect.poll(() => isLight(page), { message: "the first paint after a reload follows the device too" }).toBe(false);
  });

  test("a device change that lands while the app re-subscribes is not lost", async ({ page }) => {
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the seeded notes committed to the device");
    await goToSection(page, "More");
    await page.emulateMedia({ colorScheme: "light" });
    await page.getByRole("button", { name: "System", exact: true }).click();
    await expect.poll(() => isLight(page)).toBe(true);
    // Let the choice settle, so the record write and its re-render are behind us.
    await expect.poll(() => page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((res, rej) => { const o = indexedDB.open("mindcraft"); o.onsuccess = () => res(o.result); o.onerror = () => rej(o.error); });
      const rec = await new Promise<{ value?: { theme?: string } } | undefined>((res, rej) => { const g = db.transaction("settings", "readonly").objectStore("settings").get("prefs"); g.onsuccess = () => res(g.result); g.onerror = () => rej(g.error); });
      db.close();
      return rec?.value?.theme;
    })).toBe("system");

    // The browser tells a media query list about a change at its next rendering update, and a list that is
    // created after the change starts out already knowing the new answer, so it never reports one. Any
    // preference change re-renders the app, and the app used to tear its listener down and make a new one
    // each time. Here the device flips and the app re-renders in the same breath, which is how a change was
    // lost about one run in a hundred when the settings write finished at the wrong moment.
    await Promise.all([
      page.emulateMedia({ colorScheme: "dark" }),
      page.evaluate(() => {
        const slider = document.getElementById("accent-hue") as HTMLInputElement;
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
        for (const v of [10, 20, 30]) {
          setter.call(slider, String(v));
          slider.dispatchEvent(new Event("input", { bubbles: true }));
        }
      }),
    ]);
    await expect
      .poll(() => isLight(page), { message: "the device is dark, so the app has to be dark", timeout: 7000 })
      .toBe(false);
  });

  test("the theme survives a reload, and the first paint is already the right one", async ({ page }) => {
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the seeded notes committed to the device");
    await goToSection(page, "More");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect.poll(() => isLight(page), { message: "choosing Light has to paint the light theme" }).toBe(true);

    // The record is the source of truth; the mirror is what the boot script reads before the app runs.
    const stored = await page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const open = indexedDB.open("mindcraft");
        open.onsuccess = () => resolve(open.result);
        open.onerror = () => reject(open.error);
      });
      const record = await new Promise<{ value?: { theme?: string } } | undefined>((resolve, reject) => {
        const tx = db.transaction("settings", "readonly");
        const get = tx.objectStore("settings").get("prefs");
        get.onsuccess = () => resolve(get.result);
        get.onerror = () => reject(get.error);
      });
      db.close();
      return { theme: record?.value?.theme, mirror: localStorage.getItem("mindcraft:prefs") };
    });
    expect(stored.theme).toBe("light");
    expect(JSON.parse(stored.mirror ?? "{}").resolvedTheme).toBe("light");

    await reloadApp(page);
    expect(await isLight(page), "the boot script paints from the mirror, so the class is there on load").toBe(true);
    await goToSection(page, "More");
    await expect(page.getByRole("button", { name: "Light", exact: true })).toHaveAttribute("aria-pressed", "true");
  });

  test("a preferences record that cannot be read opens the app on the defaults and says so", async ({ page }) => {
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the seeded notes committed to the device");
    await goToSection(page, "More");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect.poll(() => isLight(page)).toBe(true);

    // The record is replaced with something no build would write: a theme that is not a theme.
    await writeRawPreferences(page, { theme: "chartreuse", accentHue: "bright", uiFontSize: 900 });
    await reloadApp(page);

    // The app opened, on the defaults, and the notes are still there.
    await expect(page.getByRole("button", { name: "New note", exact: true })).toBeVisible();
    expect(await isLight(page), "the record wins over the mirror, and its theme is unreadable, so the default is painted").toBe(false);
    await goToSection(page, "More");
    await expect(page.getByText(/Some saved preferences could not be read/)).toBeVisible();
    await expect(page.getByText(/theme:/)).toBeVisible();

    // Reset preferences takes it back to a record the app wrote itself.
    page.on("dialog", (d) => void d.accept());
    await page.getByRole("button", { name: "Reset preferences" }).click();
    await expect(page.getByText(/Some saved preferences could not be read/)).toHaveCount(0);
    await reloadApp(page);
    await goToSection(page, "More");
    await expect(page.getByText(/Some saved preferences could not be read/)).toHaveCount(0);
  });

  test("a backup carries the preferences, and one written before them restores the defaults", async ({ page }) => {
    const dialogs = scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (w) => w.notes.length > 0, "the seeded notes committed to the device");
    await goToSection(page, "More");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect.poll(() => isLight(page)).toBe(true);

    const { backup, path } = await exportBackup(page);
    expect(backup.version, "a backup written today is version 4").toBe(4);
    expect(backup.settings?.theme, "the file carries the preferences").toBe("light");

    // Back to dark, then restore the file: the preferences come back with the notes.
    await goToSection(page, "More");
    await page.getByRole("button", { name: "Dark", exact: true }).click();
    await expect.poll(() => isLight(page)).toBe(false);
    const report = await importBackup(page, dialogs, path);
    expect(report, `the import must not report a problem with the preferences: ${report}`).not.toContain("preference");
    await expect.poll(() => isLight(page), { message: "the restored preferences apply straight away" }).toBe(true);

    // A file from before version 4 has no preferences in it, and says so instead of pretending.
    const { writeFile } = await import("node:fs/promises");
    const v3Path = path.replace(/\.json$/, "-v3.json");
    await writeFile(v3Path, JSON.stringify({ app: "mindcraft", version: 3, exported: "2026-01-01T00:00:00.000Z", notes: [], folders: [], files: [], revisions: {} }), "utf8");
    const oldReport = await importBackup(page, dialogs, v3Path);
    expect(oldReport, `a version 3 file must say what happened to the preferences: ${oldReport}`).toContain("no preferences");
    await expect.poll(() => isLight(page), { message: "a file without preferences restores the defaults" }).toBe(false);
  });
});
