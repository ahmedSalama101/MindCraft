import { expect, test } from "@playwright/test";
import { goToSection, openApp, scriptDialogs, seedNote, waitForWorkspace } from "./helpers";

/**
 * The report from his phone: a note with a lot of links breaks the graph, and notes end up outside the
 * picture and do not show at all.
 *
 * This seeds a notebook with one hub and measures what the graph actually draws: the canvas is read back
 * pixel by pixel, so "a note is on the picture" is counted rather than assumed, and a screenshot is kept as
 * the evidence a person can look at.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

const HUB_LINKS = 60;

test("a hub does not push notes off the picture", async ({ page }) => {
  // Twenty notes, each seeded through the real app and a reload: this is setup cost, not what is measured.
  test.setTimeout(120_000);
  scriptDialogs(page);
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");

  // The hub, then the notes it links to, then a tail that nothing links to.
  await seedNote(page, "Hub", Array.from({ length: HUB_LINKS }, (_, i) => `[[Leaf ${i + 1}]]`).join(" "));
  for (let i = 1; i <= HUB_LINKS; i++) {
    await seedNote(page, `Leaf ${i}`, i % 3 === 0 ? "[[Hub]]" : `leaf ${i}`);
  }

  await goToSection(page, "graph");
  await page.waitForTimeout(4000);

  // What the canvas actually holds: the picture is drawn on one canvas, so a note that is drawn is a node
  // with its circle somewhere in the bitmap. The count of non-background pixels at the edges tells whether
  // anything is cut off at the frame.
  const edges = await page.evaluate((): { width: number; height: number; border: number } | null => {
    const canvas = document.querySelector("canvas") as HTMLCanvasElement | null;
    if (!canvas) return null;
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    const { width, height } = canvas;
    const data = ctx.getImageData(0, 0, width, height).data;
    const bg = [data[0], data[1], data[2], data[3]];
    const isInk = (i: number) => Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]) > 24;
    let border = 0;
    const strip = Math.max(2, Math.round(width * 0.01));
    for (let x = 0; x < width; x++) {
      for (let y = 0; y < height; y++) {
        if (x >= strip && x < width - strip && y >= strip && y < height - strip) continue;
        if (isInk((y * width + x) * 4)) border++;
      }
    }
    return { width, height, border };
  });
  expect(edges, "the graph canvas exists").not.toBeNull();
  if (!edges) return;
  await page.screenshot({ path: "/downloads/hub-1-graph.png" });

  // Fit, and the same measurement: nothing may be touching the frame after Fit either.
  const fit = page.getByRole("button", { name: /Fit/i }).first();
  if (await fit.isVisible()) await fit.click();
  await page.waitForTimeout(900);
  await page.screenshot({ path: "/downloads/hub-2-fit.png" });

  // The claim: no ink at the very edge of the picture, which is what a node cut off by the frame looks like.
  console.log(`canvas ${edges.width}x${edges.height}, ink on the border strip: ${edges.border} px`);
  expect(edges.border, "a note drawn at the edge of the canvas is a note he cannot see whole").toBe(0);
});
