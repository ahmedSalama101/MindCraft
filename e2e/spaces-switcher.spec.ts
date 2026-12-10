import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { openApp, reloadApp } from "./helpers";

/**
 * The space switcher: the bar above the search field, the menu it opens, and the four things it does.
 *
 * Every state here is a real device. The space a test creates, renames or deletes is written by the app
 * itself through the same controls a person presses, so what is asserted is the app's behaviour and the
 * record it leaves, not a fixture's shape.
 *
 * The pictures are in /tmp/shots/spaces; they are for a person to look at, not a baseline.
 */
const SHOTS = "/tmp/shots/spaces";

/** Answers the browser dialogs the switcher uses: prompts with the next planned text, confirms accepted. */
function planDialogs(page: Page, prompts: string[], confirms: boolean[] = []) {
  const asked: string[] = [];
  page.on("dialog", async (dialog) => {
    asked.push(dialog.message());
    if (dialog.type() === "prompt") await dialog.accept(prompts.shift() ?? "");
    else if (confirms.shift() === false) await dialog.dismiss();
    else await dialog.accept();
  });
  return asked;
}

async function steady(page: Page, width = 1280, height = 900): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" });
}

async function shot(page: Page, name: string): Promise<void> {
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const bar = (page: Page) => page.getByRole("button", { name: /^Space: / });
const menu = (page: Page) => page.getByRole("menu", { name: "Spaces" });
const openMenu = async (page: Page) => {
  await bar(page).click();
  await expect(menu(page)).toBeVisible();
};

/** The index as the device holds it: the names, and which ones carry a deleted stamp. */
async function indexOf(page: Page): Promise<{ name: string; deleted: boolean }[]> {
  return page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const value = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction("docs", "readonly");
      const get = tx.objectStore("docs").get("spaces");
      get.onsuccess = () => resolve((get.result as { value?: unknown } | undefined)?.value);
      get.onerror = () => reject(get.error);
    });
    db.close();
    const spaces = ((value as { spaces?: { name: string; deletedAt?: number }[] } | null)?.spaces ?? []);
    return spaces.map((space) => ({ name: space.name, deleted: space.deletedAt !== undefined }));
  });
}

test("the menu on a device with two spaces, and what a switch does to the note that is open", async ({ page }) => {
  planDialogs(page, ["Work"]);
  await steady(page);
  await openApp(page);
  await expect(bar(page)).toContainText("Notes");

  // A second space, made the way a person makes one.
  await openMenu(page);
  await page.getByRole("menuitem", { name: "New space…" }).click();
  await expect(page.getByText(/Created “Work”/)).toBeVisible();
  await expect(bar(page), "creating does not switch").toContainText("Notes");

  // A note open, so the switch has something to close.
  await page.getByRole("button", { name: /^Welcome to MindCraft/ }).first().click();
  await expect(page.getByRole("button", { name: "Back to notes" })).toBeVisible();

  await openMenu(page);
  await expect(page.getByRole("menuitem", { name: /Work/ })).toBeVisible();
  await shot(page, "01-menu-desktop");
  await page.getByRole("menuitem", { name: /Work/ }).click();

  // The bar follows the space, the note closes, and the list is the other notebook's.
  await expect(bar(page)).toContainText("Work");
  await expect(page.getByRole("button", { name: "Back to notes" })).toHaveCount(0);
  await expect(page.getByText(/Switched to Work\./)).toBeVisible();
  await expect(page.getByText("No notes yet", { exact: false })).toBeVisible();
  await expect(page.getByRole("button", { name: /^Welcome to MindCraft/ })).toHaveCount(0);
  expect((await indexOf(page)).map((space) => space.name)).toEqual(["Notes", "Work"]);
});

test("the menu at 390", async ({ page }) => {
  planDialogs(page, ["Work"]);
  await steady(page, 390, 844);
  await openApp(page);
  await openMenu(page);
  await page.getByRole("menuitem", { name: "New space…" }).click();
  await expect(page.getByText(/Created “Work”/)).toBeVisible();
  await openMenu(page);
  await shot(page, "02-menu-phone");
  await expect(page.getByRole("menuitem", { name: /Work/ })).toBeVisible();
});

test("one space: the delete row is there and cannot be pressed", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await openMenu(page);
  const remove = page.getByRole("menuitem", { name: "Delete this space…" });
  await expect(remove).toBeVisible();
  await expect(remove).toBeDisabled();
  await expect(page.getByText("A device needs at least one space.")).toBeVisible();
  await shot(page, "03-single-space");
});

test("create, rename, delete and restore, each leaving the record it says it leaves", async ({ page }) => {
  const asked = planDialogs(page, ["Ideas", "Ideas 2"]);
  await steady(page);
  await openApp(page);

  await openMenu(page);
  await page.getByRole("menuitem", { name: "New space…" }).click();
  await expect(page.getByText(/Created “Ideas”/)).toBeVisible();

  await openMenu(page);
  await page.getByRole("menuitem", { name: "Rename this space…" }).click();
  // The rename acts on the space that is open, which is still the first one.
  await expect(bar(page)).toContainText("Ideas 2");
  expect((await indexOf(page)).map((space) => space.name)).toEqual(["Ideas 2", "Ideas"]);

  // Deleting the open space moves the person to the other one, and the notes stay on the device.
  await openMenu(page);
  await page.getByRole("menuitem", { name: "Delete this space…" }).click();
  const deleteQuestion = page.getByRole("dialog", { name: "Delete the space “Ideas 2”?" });
  await expect(deleteQuestion, "the delete is confirmed by name, in the app's own dialog").toBeVisible();
  await expect(deleteQuestion).toContainText("notes stay on this device");
  await deleteQuestion.getByRole("button", { name: "Delete space" }).click();
  await expect(page.getByText(/Deleted “Ideas 2”\. Its notes are still on this device\./)).toBeVisible();
  await expect(bar(page)).toContainText("Ideas");
  expect(await indexOf(page)).toEqual([{ name: "Ideas 2", deleted: true }, { name: "Ideas", deleted: false }]);

  // And it is offered back, which is what a soft delete looks like on screen.
  await openMenu(page);
  // One live space is left, so the last-space rule shows here too: the row cannot be pressed.
  await expect(page.getByRole("menuitem", { name: "Delete this space…" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Restore “Ideas 2”" }).click();
  await expect(page.getByText(/Restored “Ideas 2”\./)).toBeVisible();
  expect(await indexOf(page)).toEqual([{ name: "Ideas 2", deleted: false }, { name: "Ideas", deleted: false }]);
  // The delete question is drawn in the app now, asserted above; no native dialog asks for it.
  expect(asked.some((message) => message.includes("Delete the space")), "no native dialog asks for the delete").toBe(false);
});

test("the space survives a reload: the app opens the one that was open", async ({ page }) => {
  planDialogs(page, ["Work"]);
  await steady(page);
  await openApp(page);
  await openMenu(page);
  await page.getByRole("menuitem", { name: "New space…" }).click();
  await expect(page.getByText(/Created “Work”/)).toBeVisible();
  await openMenu(page);
  await page.getByRole("menuitem", { name: /Work/ }).click();
  await expect(bar(page)).toContainText("Work");

  await reloadApp(page);
  await expect(bar(page)).toContainText("Work");
  await openMenu(page);
  await expect(page.getByRole("menuitem", { name: /Work/ })).toBeVisible();
});
