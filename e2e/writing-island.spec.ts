import { expect, test } from "@playwright/test";
import { newNote, openApp, openNote, reloadApp, scriptDialogs, uniqueTitle } from "./helpers";

test.describe("writing island", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("at 390 every formatting tool fits, is readable, and changes the note", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island tools");
    await newNote(page, title, "plain text\n", { expectRow: false });
    const tools = page.getByRole("toolbar", { name: "Formatting" });
    await expect(tools).toBeVisible();
    const rows = await tools.locator("button").evaluateAll((buttons) => buttons.map((button) => {
      const r = button.getBoundingClientRect();
      const s = getComputedStyle(button);
      return { top: r.top, left: r.left, right: r.right, width: r.width, height: r.height, font: parseFloat(s.fontSize), name: button.getAttribute("aria-label") || button.textContent };
    }));
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => Math.round(r.top))).size, "two formatting rows").toBe(2);
    for (const row of rows) {
      expect(row.name).toBeTruthy();
      expect(row.left).toBeGreaterThanOrEqual(0);
      expect(row.right).toBeLessThanOrEqual(390);
      expect(row.width).toBeGreaterThanOrEqual(30);
      expect(row.height).toBeGreaterThanOrEqual(40);
      expect(row.font).toBeGreaterThanOrEqual(12);
    }
    expect(await tools.evaluate((el) => el.scrollWidth <= el.clientWidth), "no horizontal toolbar scroll").toBe(true);
    const body = page.getByPlaceholder(/Start writing/);
    const names = await tools.getByRole("button").evaluateAll((buttons) => buttons.map((b) => b.getAttribute("aria-label") || b.textContent || ""));
    for (const name of names) {
      await body.fill("plain text\n");
      await body.focus();
      await body.evaluate((el) => (el as HTMLTextAreaElement).setSelectionRange(0, 5));
      await tools.getByRole("button", { name, exact: true }).click();
      await expect(body, `${name} must edit, not be a dead button`).not.toHaveValue("plain text\n");
    }
    // The old inline scroller must be removed, not hidden by a media query.
    await expect(page.locator("main .safe-b.overflow-x-auto")).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("island-390.png") });
    const navigation = tools.locator("..").getByRole("button");
    for (const button of await navigation.all()) {
      const box = await button.boundingBox();
      expect(box, "every island control must have a readable, clickable box").not.toBeNull();
      expect(box!.x, "navigation stays inside the left edge").toBeGreaterThanOrEqual(0);
      expect(box!.x + box!.width, "navigation stays inside the right edge, including Read and Undo").toBeLessThanOrEqual(390);
    }
  });

  test("read mode contracts; standard motion and reduced motion obey the tokens", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island motion");
    await newNote(page, title, "plain text\n", { expectRow: false });
    const tools = page.getByRole("toolbar", { name: "Formatting" });
    const island = tools.locator("..");
    const editHeight = (await island.boundingBox())!.height;
    const timing = await tools.evaluate((el) => ({ duration: getComputedStyle(el).animationDuration, token: getComputedStyle(el).getPropertyValue("--motion-standard").trim() }));
    const seconds = (s: string) => s.endsWith("ms") ? parseFloat(s) / 1000 : parseFloat(s);
    expect(seconds(timing.duration)).toBe(seconds(timing.token));
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(tools).toHaveCount(0);
    const readIsland = page.getByRole("button", { name: "Back to notes", exact: true }).locator("../..");
    expect((await readIsland.boundingBox())!.height).toBeLessThan(editHeight);
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    const reduced = await tools.evaluate((el) => ({ animation: getComputedStyle(el).animationDuration, transition: getComputedStyle(el.parentElement!).transitionDuration }));
    expect(seconds(reduced.animation)).toBeLessThanOrEqual(0.001);
    expect(seconds(reduced.transition)).toBeLessThanOrEqual(0.001);
  });

  test("undo is absent in a fresh session and appears after editing; Code block works from More", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Island undo");
    await newNote(page, title, "plain text\n", { expectRow: false });
    await reloadApp(page);
    await openNote(page, title);
    const undo = page.getByRole("button", { name: "Undo last change", exact: true });
    await expect(undo).toHaveCount(0);
    const body = page.getByPlaceholder(/Start writing/);
    await body.fill("changed text\n");
    await expect(undo).toBeVisible();
    await undo.click();
    await expect(body).toHaveValue("plain text\n");
    await page.getByRole("button", { name: "More actions", exact: true }).click();
    await page.getByRole("button", { name: "Code block", exact: true }).click();
    await expect(body).toHaveValue(/```\ncode\n```/);
  });
});
