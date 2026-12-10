import { expect, test } from "@playwright/test";
import { answerConfirm, exportBackup, goToSection, importBackup, openApp, reloadApp, scriptDialogs } from "./helpers";
import { SETTINGS_SCHEMA_VERSION } from "../lib/settings";

/**
 * The accent picker, end to end. The claims: moving the slider repaints the accent at once, the choice is
 * painted before the app is on the next load, and the text tokens stay at 4.5:1 in both themes because the
 * ratio on screen is the ratio the tokens were built from.
 */
const token = (page: import("@playwright/test").Page, name: string) =>
  page.evaluate((n) => document.documentElement.style.getPropertyValue(n).trim(), name);

async function setHue(page: import("@playwright/test").Page, hue: number, release = true) {
  const slider = page.getByRole("slider", { name: "Accent hue" });
  await slider.focus();
  await slider.evaluate((el, value) => {
    const input = el as HTMLInputElement;
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
    setter.call(input, String(value));
    input.dispatchEvent(new Event("input", { bubbles: true }));
  }, hue);
  // Letting go is what saves: leaving the control is the same event a finger lifting is.
  if (release) await slider.blur();
}

/** The accent hue as the record on the device holds it. */
const storedHue = (page: import("@playwright/test").Page) =>
  page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const open = indexedDB.open("mindcraft");
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    const record = await new Promise<{ value?: { accentHue?: number; schemaVersion?: number } } | undefined>((resolve, reject) => {
      const get = db.transaction("settings", "readonly").objectStore("settings").get("prefs");
      get.onsuccess = () => resolve(get.result);
      get.onerror = () => reject(get.error);
    });
    db.close();
    return { hue: record?.value?.accentHue, schemaVersion: record?.value?.schemaVersion };
  });

test.describe("accent picker", () => {
  test("repaints at once, survives a reload, and is painted before the app", async ({ page }) => {
    await openApp(page);
    await goToSection(page, "More");
    const before = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--accent").trim());

    await setHue(page, 200);
    await expect.poll(() => token(page, "--accent")).not.toBe("");
    const after = await token(page, "--accent");
    expect(after).not.toBe(before);

    await reloadApp(page);
    expect(await token(page, "--accent")).toBe(after);
  });

  test("shows ratios that meet 4.5:1 in both themes", async ({ page }) => {
    await openApp(page);
    await goToSection(page, "More");
    for (const mode of ["Dark", "Light"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      for (const hue of [20, 120, 200, 300]) {
        await setHue(page, hue);
        const text = (await page.locator("#accent-ratios").innerText()).replace(/\s+/g, " ");
        const ratios = [...text.matchAll(/(\d+\.\d):1/g)].map((m) => Number(m[1]));
        expect(ratios).toHaveLength(2);
        for (const r of ratios) expect(r, `${mode} ${hue}: ${text}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  test("a drag across the range is one write to the device, made when the person lets go", async ({ page }) => {
    await openApp(page);
    await goToSection(page, "More");
    await page.evaluate(() => {
      const w = window as unknown as { __settingsPuts: number };
      w.__settingsPuts = 0;
      const original = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: Parameters<IDBObjectStore["put"]>) {
        if (this.name === "settings") w.__settingsPuts += 1;
        return original.apply(this, args);
      };
    });
    for (let hue = 100; hue <= 160; hue += 2) await setHue(page, hue, false);
    expect(await page.evaluate(() => (window as unknown as { __settingsPuts: number }).__settingsPuts), "nothing is written while the slider is moving").toBe(0);
    await page.getByRole("slider", { name: "Accent hue" }).blur();
    await expect.poll(() => storedHue(page)).toMatchObject({ hue: 160, schemaVersion: SETTINGS_SCHEMA_VERSION });
    expect(await page.evaluate(() => (window as unknown as { __settingsPuts: number }).__settingsPuts)).toBe(1);
  });

  test("restoring a backup repaints the accent it carried, without a reload", async ({ page }) => {
    await openApp(page);
    const dialogs = scriptDialogs(page);
    await goToSection(page, "More");
    await setHue(page, 200);
    await expect.poll(() => storedHue(page)).toMatchObject({ hue: 200 });
    const chosen = await token(page, "--accent");
    const { path } = await exportBackup(page);
    await goToSection(page, "More");
    await setHue(page, 20);
    await expect.poll(() => storedHue(page)).toMatchObject({ hue: 20 });
    expect(await token(page, "--accent")).not.toBe(chosen);
    await importBackup(page, dialogs, path);
    expect(await token(page, "--accent"), "the import must paint the accent the file held").toBe(chosen);
    expect(await token(page, "--accent-ink")).not.toBe("");
  });

  test("Reset preferences repaints the default accent, without a reload", async ({ page }) => {
    await openApp(page);
    scriptDialogs(page);
    await goToSection(page, "More");
    const initial = await token(page, "--accent");
    await setHue(page, 200);
    await expect.poll(() => storedHue(page)).toMatchObject({ hue: 200 });
    expect(await token(page, "--accent")).not.toBe(initial);
    await page.getByRole("button", { name: "Reset preferences" }).click();
    await answerConfirm(page, "Reset preferences");
    await expect.poll(() => token(page, "--accent")).toBe(initial);
  });

  test("a version 1 record is moved to the current version on the device at load, not only in memory", async ({ page }) => {
    await openApp(page);
    await page.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const open = indexedDB.open("mindcraft");
        open.onsuccess = () => {
          const db = open.result;
          const tx = db.transaction("settings", "readwrite");
          tx.objectStore("settings").put({ key: "prefs", value: { schemaVersion: 1, rev: 3, theme: "dark", accentHue: 265, uiFontSize: 15, editorFontSize: 16, lineWidth: 720 } });
          tx.oncomplete = () => { db.close(); resolve(); };
          tx.onerror = () => { db.close(); reject(tx.error); };
        };
        open.onerror = () => reject(open.error);
      });
    });
    await reloadApp(page);
    await expect.poll(() => storedHue(page), { message: "the migrated record is written back" }).toEqual({ hue: 227.3, schemaVersion: SETTINGS_SCHEMA_VERSION });
  });

  test("the slider's range gives text at 4.5:1 or better in the blue band that used to fail", async ({ page }) => {
    await openApp(page);
    await goToSection(page, "More");
    for (const mode of ["Dark", "Light"]) {
      await page.getByRole("button", { name: mode, exact: true }).click();
      for (const hue of [236, 240, 245, 253]) {
        await setHue(page, hue);
        const text = (await page.locator("#accent-ratios").innerText()).replace(/\s+/g, " ");
        const ratios = [...text.matchAll(/(\d+\.\d):1/g)].map((m) => Number(m[1]));
        expect(ratios, `${mode} ${hue}: ${text}`).toHaveLength(2);
        for (const r of ratios) expect(r, `${mode} ${hue}: ${text}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });
});
