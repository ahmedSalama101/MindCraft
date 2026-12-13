import { expect, test } from "@playwright/test";
import { evidence, goToSection, openApp, waitForWorkspace } from "./helpers";

/**
 * His words: "اظبط الحركة مع الزوم عشان النودز مش بتبان كلها لو عملت زوم وحركت الجراف" - zoom and drag, and
 * not all the notes show. The graph is one canvas with no DOM to ask, so this reads the bitmap back: ink on
 * the frame's edge is a note cut by the edge, and a canvas with no ink in it at all is every note lost.
 *
 * It fails on a build where a zoom or a pan can put the picture somewhere the canvas does not show, which is
 * what a zoom taken on an empty corner did before the view was clamped in one place.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

/** What the canvas holds: ink on the frame's edge strip, and ink anywhere inside it. */
async function measure(page: import("@playwright/test").Page): Promise<{ border: number; inside: number }> {
  return page.evaluate((): { border: number; inside: number } => {
    const canvas = document.querySelector("canvas") as HTMLCanvasElement | null;
    if (!canvas) return { border: -1, inside: -1 };
    const ctx = canvas.getContext("2d");
    if (!ctx) return { border: -1, inside: -1 };
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    const bg = [data[0], data[1], data[2], data[3]];
    const isInk = (i: number) => Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 24;
    let border = 0;
    let inside = 0;
    const strip = Math.max(2, Math.round(width * 0.01));
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        if (!isInk((y * width + x) * 4)) continue;
        if (x >= strip && x < width - strip && y >= strip && y < height - strip) inside++;
        else border++;
      }
    }
    return { border, inside };
  });
}

/** A wheel over a point of the canvas: the app's own zoom, the way a trackpad sends it. */
async function wheelAt(page: import("@playwright/test").Page, at: { x: number; y: number }, ticks: number) {
  await page.evaluate(({ at, ticks }) => {
    const canvas = document.querySelector("canvas") as HTMLCanvasElement;
    const r = canvas.getBoundingClientRect();
    for (let i = 0; i < ticks; i++) {
      canvas.dispatchEvent(new WheelEvent("wheel", {
        deltaY: -300,
        clientX: r.left + at.x,
        clientY: r.top + at.y,
        bubbles: true,
        cancelable: true,
      }));
    }
  }, { at, ticks });
}

test("a zoom on an empty corner keeps the notes on the canvas", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the first-run notes");
  await goToSection(page, "Graph");
  // The graph tab answers at once and the canvas arrives a frame later (GraphWhenReady), so wait for the
  // canvas itself rather than for a number of milliseconds.
  await page.waitForSelector("canvas", { timeout: 20_000 });
  await page.waitForTimeout(3500);

  const before = await measure(page);
  expect(before.inside, "the graph draws something to start with").toBeGreaterThan(0);

  const zoomLabel = page.locator("canvas ~ div span[aria-live='polite'], span[aria-live='polite']").first();
  const zoomBefore = await zoomLabel.textContent();

  // Three zooms deep, over the top-right corner, where there is nothing to hold on to.
  await wheelAt(page, { x: 384, y: 4 }, 6);
  await page.waitForTimeout(400);
  // The gesture has to have done something, or "the notes are still there" is a test of nothing.
  const zoomAfter = await zoomLabel.textContent();
  expect(parseInt(zoomAfter ?? "0", 10), `the wheel zoomed (${zoomBefore} -> ${zoomAfter})`).toBeGreaterThan(parseInt(zoomBefore ?? "0", 10));
  await page.screenshot({ path: evidence("view-1-zoomed.png") });
  const zoomed = await measure(page);
  expect(zoomed.inside, "a zoom cannot leave the canvas with nothing on it").toBeGreaterThan(0);

  // And the same after a drag of the picture, which is the second half of what he reported.
  await page.mouse.move(200, 500);
  await page.mouse.down();
  await page.mouse.move(380, 820, { steps: 12 });
  await page.mouse.up();
  await page.waitForTimeout(300);
  const dragged = await measure(page);
  expect(dragged.inside, "a drag cannot carry the picture off the canvas").toBeGreaterThan(0);
  await page.screenshot({ path: evidence("view-2-dragged.png") });
});

test("Fit puts the whole picture back, cut by nothing", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the first-run notes");
  await goToSection(page, "Graph");
  await page.waitForTimeout(3500);

  await wheelAt(page, { x: 384, y: 4 }, 6);
  await page.waitForTimeout(300);

  const fit = page.getByRole("button", { name: /Fit/i }).first();
  await expect(fit).toBeVisible();
  await fit.click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: evidence("view-3-fit.png") });

  const after = await measure(page);
  expect(after.inside, "Fit draws the notes").toBeGreaterThan(0);
  expect(after.border, "Fit leaves no note cut by the edge of the picture").toBe(0);
});
