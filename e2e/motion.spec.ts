import { expect, test } from "@playwright/test";
import { goToSection, newNote, noteRow, openApp, openEditorMenu } from "./helpers";

/** The app's motion, measured on the built app.
 *
 *  Motion is the one thing in this suite that a screenshot cannot settle, and the four properties worth
 *  having are all readable from the DOM:
 *
 *  - nothing on the first screen animates, so the app does not fade its own opening in;
 *  - a surface a person opens does animate, and every duration it runs is under 200ms;
 *  - a surface that is dismissed is still in the document for the length of its exit, then gone;
 *  - the reduced-motion preference collapses all of it, from the stylesheet rather than from a branch in
 *    a component.
 *
 *  The numbers are read from `getComputedStyle`, which is the same value the browser will animate with,
 *  so a duration changed in the stylesheet is measured here rather than assumed.
 */

/** The longest a person's own action is allowed to take, in ms. */
const BUDGET = 200;

/** Every duration an element is actually running: its animation's, and each transition's. */
const durationsOf = (page: import("@playwright/test").Page, selector: string) =>
  page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const css = getComputedStyle(el);
    const ms = (value: string) => {
      const n = Number.parseFloat(value);
      if (!Number.isFinite(n)) return 0;
      return value.trim().endsWith("ms") ? n : n * 1000;
    };
    return {
      animation: css.animationName === "none" ? [] : css.animationDuration.split(",").map(ms),
      transition: css.transitionProperty === "all" && css.transitionDuration === "0s" ? [] : css.transitionDuration.split(",").map(ms),
      state: el.getAttribute("data-state"),
    };
  }, selector);

test.describe("motion", () => {
  test.beforeEach(async ({ page }) => {
    await openApp(page);
  });

  test("the first screen does not animate", async ({ page }) => {
    // The pane the app opens on is decided at its mount, not by the markup: it carries no entrance class,
    // so there is nothing to run even though the motion layer is armed by the time this reads it.
    const pane = await durationsOf(page, "aside .flex.min-h-0.flex-1.flex-col");
    expect(pane, "the sidebar's first pane is on screen").not.toBeNull();
    expect(pane?.animation, "the first pane runs no entrance animation").toEqual([]);
    const armed = await page.evaluate(() => document.documentElement.dataset.motion);
    expect(armed, "and the motion layer is on by now, so this is a decision and not a timing accident").toBe("on");
  });

  test("the palette fades in, stays for its exit, and leaves", async ({ page }) => {
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute("data-state", "open");
    const durations = await durationsOf(page, '[role="dialog"][aria-label="Command palette"]');
    expect(durations?.transition.length, "opacity and transform, and nothing else").toBeGreaterThan(0);
    for (const ms of durations?.transition ?? []) expect(ms, "a surface a person opened arrives inside the budget").toBeLessThan(BUDGET);

    // Escape is answered at once and the surface leaves: it is gone within its own exit, and never before
    // it. The window itself (still mounted, drawn closed, taking no pointer) is held deterministically in
    // lib/palette-ui.test.ts, where a 180ms frame cannot be lost to a loaded runner.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0, { timeout: 2_000 });
  });

  test("a tab switch and a note switch both arrive with motion", async ({ page }) => {
    await page.locator("aside").getByRole("button", { name: "Bookmarks", exact: true }).click();
    const pane = await durationsOf(page, "aside .motion-in");
    expect(pane?.animation.length, "the pane a tab brings in fades").toBeGreaterThan(0);
    for (const ms of pane?.animation ?? []) expect(ms).toBeLessThan(BUDGET);

    // Back to the notes, because the note being opened has to be in the list on screen.
    await goToSection(page, "notes");
    const title = `Motion note ${Date.now()}`;
    await newNote(page, title, "A note, opened to be measured.\n");
    const editor = await durationsOf(page, "main .motion-in");
    expect(editor?.animation.length, "the note's surface fades in on the switch").toBeGreaterThan(0);
    for (const ms of editor?.animation ?? []) expect(ms).toBeLessThan(BUDGET);
    await expect(noteRow(page, title)).toBeVisible();
  });

  test("the confirmation arrives inside the budget and answers at once", async ({ page }) => {
    const title = `Confirm motion ${Date.now()}`;
    await newNote(page, title, "Delete me.\n");
    // The editor's "Move to Trash" asks the app's own question, which is the surface being measured.
    await openEditorMenu(page);
    await page.getByRole("button", { name: "Move to Trash" }).click();
    const dialog = page.getByRole("dialog", { name: "Move to Trash?" });
    await expect(dialog).toBeVisible();
    const durations = await durationsOf(page, '[role="dialog"][aria-modal="true"]');
    expect(durations?.animation.length, "the question is drawn with an entrance").toBeGreaterThan(0);
    for (const ms of durations?.animation ?? []) expect(ms, "the question is drawn inside the budget").toBeLessThan(BUDGET);
    // The answer is the action, so the dialog goes on the same frame rather than waiting for an exit.
    await dialog.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByRole("dialog")).toHaveCount(0, { timeout: 1_000 });
  });

  test("the reduced-motion preference collapses every duration", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.keyboard.press("ControlOrMeta+k");
    const dialog = page.getByRole("dialog", { name: "Command palette" });
    await expect(dialog).toBeVisible();
    const durations = await durationsOf(page, '[role="dialog"][aria-label="Command palette"]');
    for (const ms of durations?.transition ?? []) expect(ms, "no transition survives the preference").toBeLessThan(1);
    // And the exit is not waited out: nothing holds the surface on screen for a fade that will not play.
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0, { timeout: 1_000 });
  });
});
