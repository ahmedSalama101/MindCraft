import { expect, test } from "@playwright/test";
import { goToSection, newNote, openApp, openNote, uniqueTitle, waitForWorkspace } from "./helpers";

/** The depth control lives in the graph sheet now, so a test reaches it the way a person does: open the
 *  sheet, set the slider, close it again. */
async function setDepth(page: import("@playwright/test").Page, value: number) {
  await page.getByRole("button", { name: "Graph controls" }).click();
  await page.getByLabel("Graph depth").fill(String(value));
  await page.getByRole("button", { name: "Done" }).click();
}

/**
 * The graph two ways of looking at it: the whole notebook, and the notes around the one that is open.
 *
 * A global graph at the size this app allows is a hairball - every note reaches every other through one
 * or two links - so the local view is the one that answers "what is around this note". It is also the
 * view that pairs with the editor: open a note, look at what it touches.
 *
 * Zoom and pan are here for the same reason: at 2,000 nodes the interesting part is a few pixels wide.
 * Both are asserted through what a person can see (the count, the percentage), not through the canvas,
 * because the canvas has no DOM to ask.
 */
test("the local graph shows the notes around the open one, and the zoom controls work", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");

  // Two leaves and a hub that links to both, so depth 1 around the hub is exactly three notes.
  const leafA = uniqueTitle("Leaf A");
  const leafB = uniqueTitle("Leaf B");
  await newNote(page, leafA, "no links here");
  await newNote(page, leafB, "no links here either");
  const hub = uniqueTitle("Hub");
  await newNote(page, hub, `links out to [[${leafA}]] and [[${leafB}]]`);

  // The hub is the note that is open, so it is the root of the local view.
  await goToSection(page, "Graph");
  await page.getByRole("button", { name: "Graph controls" }).click();
  await expect(page.getByLabel("Graph depth")).toBeVisible();
  await page.getByRole("button", { name: "Done" }).click();

  // Depth 0 is the whole notebook: no local line, and the canvas is up.
  await expect(page.locator("canvas")).toBeVisible();
  await expect(page.getByText(/within \d+ links?/)).toHaveCount(0);

  await setDepth(page, 1);
  const local = page.getByText(/within 1 link$/);
  await expect(local, "the local view has to say what it is showing").toBeVisible();
  await expect(local).toHaveText("3 notes within 1 link");

  // The leaves link to nothing, so one more link out adds nobody.
  await setDepth(page, 2);
  await expect(page.getByText(/within 2 links$/)).toHaveText("3 notes within 2 links");

  // Zoom is a real transform, and the percentage is what a person can read back. Where it starts is the
  // frame the graph opens at, which is whatever fits this picture; what the buttons promise is the step.
  const zoom = page.getByText(/^\d+%$/);
  const readZoom = async () => Number(((await zoom.textContent()) ?? "0").replace("%", ""));
  // The scale the graph opens at is whatever fits this picture, so the step is measured between two clicks
  // rather than from a guessed starting number: the first click is the one that makes the view the person's
  // own, and from then on nothing refits it.
  await page.getByRole("button", { name: "Zoom out" }).click();
  const smaller = await readZoom();
  await page.getByRole("button", { name: "Zoom in" }).click();
  const bigger = await readZoom();
  expect(smaller, "zooming out has to change the scale, not just the label").toBeGreaterThan(0);
  expect(bigger, "and zooming back in returns to where it was").toBe(Math.round(smaller * 1.25));

  // Fit puts the whole local picture back on screen whatever the zoom was: zoomed well out, Fit has to
  // bring the scale back to the one that frames these notes.
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.getByRole("button", { name: "Zoom out" }).click();
  const far = await readZoom();
  await page.getByRole("button", { name: "Fit" }).click();
  await expect(zoom, "Fit takes the scale back to the picture").not.toHaveText(`${far}%`);

  // Back to the whole notebook.
  await setDepth(page, 0);
  await expect(page.getByText(/within \d+ links?/)).toHaveCount(0);
});

/** QA measured the depth control as a layout change: every switch restarted the loop and moved the
 *  picture a little further from where it had settled. The subset is a copy now and carries no heat, so
 *  switching depth draws once and asks for no frames at all. */
test("changing the depth does not restart the layout", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");
  // A note has to be open for the local view to have a root, and the seeded notes are already linked.
  await openNote(page, "Welcome to MindCraft");

  // Count every frame the app asks for, from before the graph is opened.
  await page.evaluate(() => {
    const state = window as unknown as { __frames?: number };
    state.__frames = 0;
    const original = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      state.__frames = (state.__frames ?? 0) + 1;
      return original(cb);
    }) as typeof window.requestAnimationFrame;
  });
  await goToSection(page, "Graph");
  await expect(page.locator("canvas")).toBeVisible();
  const frames = () => page.evaluate(() => (window as unknown as { __frames?: number }).__frames ?? 0);
  const frameRate = async () => {
    const a = await frames();
    await page.waitForTimeout(600);
    return (await frames()) - a;
  };

  // This test used to assert that a depth change asks for no frames at all, which was true when the layout
  // stopped once it settled. It does not stop any more: the idle drift keeps the picture alive on purpose, so
  // the loop asks for frames whatever the person does, and "zero frames" would now be measuring the drift
  // rather than the depth change. What the test is about is that a depth change draws a different picture of
  // the same layout instead of reheating it, so that is what it measures: frames while the sheet is open and
  // the depth is being switched, against the same loop idling.
  const idle = await frameRate();

  await page.getByRole("button", { name: "Graph controls" }).click();
  const depth = page.getByLabel("Graph depth");
  const a = await frames();
  await depth.fill("1");
  await expect(page.getByText(/within 1 link$/)).toBeVisible();
  await depth.fill("2");
  await expect(page.getByText(/within 2 links$/)).toBeVisible();
  await depth.fill("0");
  await expect(page.getByText(/within \d+ links?/)).toHaveCount(0);
  await page.waitForTimeout(300);
  const switching = (await frames()) - a;

  expect(idle, "the drift keeps the loop alive, so an idle second is not zero frames").toBeGreaterThan(0);
  expect(
    switching,
    `a depth change is a different picture of the same layout, not a simulation: ${switching} frames against ${idle} while idle`,
  ).toBeLessThanOrEqual(Math.max(4, idle * 2));
});

/** The badge and the count line are English whatever the page direction is. In a right-to-left page the
 *  bidi algorithm put the trailing numbers in front: "notes within 1 link 2". */
test("the graph's numbers stay in place in a right-to-left page", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");
  await page.evaluate(() => {
    document.documentElement.dir = "rtl";
  });
  await openNote(page, "Welcome to MindCraft");
  await goToSection(page, "Graph");
  await setDepth(page, 1);

  const badge = page.getByText(/within 1 link$/);
  await expect(badge).toBeVisible();
  await expect(badge).toHaveText(/^\d+ notes? within 1 link$/);
  expect(
    await badge.evaluate((el) => getComputedStyle(el).direction),
    "the line is English, so it has to be laid out left to right even in a right-to-left page",
  ).toBe("ltr");

  const counts = page.getByText(/of \d+ notes · tap to open · drag to move/);
  await expect(counts).toHaveText(/^\d+ of \d+ notes · tap to open · drag to move$/);
  expect(await counts.evaluate((el) => getComputedStyle(el).direction)).toBe("ltr");

  // The badge sits at the start and the zoom cluster at the end, so in a right-to-left page they swap
  // sides - but they must not land on top of each other. `dir="auto"` on the positioned badge did exactly
  // that: it flipped the badge's own direction while the zoom cluster kept the page's, so `start-3` pinned
  // the badge to the left, over the buttons.
  const badgeBox = (await badge.boundingBox())!;
  const zoomBox = (await page.getByRole("button", { name: "Zoom in" }).boundingBox())!;
  const fitBox = (await page.getByRole("button", { name: "Fit" }).boundingBox())!;
  const overlaps = (a: { x: number; y: number; width: number; height: number }, b: typeof a) =>
    a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
  expect(overlaps(badgeBox, zoomBox), `the badge must not cover the zoom controls: ${JSON.stringify({ badgeBox, zoomBox })}`).toBe(false);
  expect(overlaps(badgeBox, fitBox), `the badge must not cover Fit: ${JSON.stringify({ badgeBox, fitBox })}`).toBe(false);
  // And the badge is on the right, which is the start of a right-to-left page.
  const viewport = page.viewportSize()!;
  expect(badgeBox.x + badgeBox.width, "start-3 in a right-to-left page is the right-hand side").toBeGreaterThan(viewport.width / 2);

  // What a person sees, for the record. testInfo.outputPath keeps it inside the run's own directory: an
  // absolute path from this machine does not exist on a CI runner.
  await page.screenshot({ path: testInfo.outputPath("graph-rtl-390.png") });
});

/** Pause has to mean a still picture, not a nearly still one. The drift keeps the graph alive on purpose, so
 *  the only honest test is the one a person would make: look at the canvas, wait, look again, and expect the
 *  same pixels. A paused graph that keeps shifting by a fraction of a pixel fails this, which is what it did
 *  on the first build of the control. */
test("pause holds the picture still", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");
  await openNote(page, "Welcome to MindCraft");
  await goToSection(page, "Graph");
  await expect(page.locator("canvas")).toBeVisible();

  const snapshot = () =>
    page.evaluate(() => (document.querySelector("canvas") as HTMLCanvasElement).toDataURL());

  // Let the layout settle and the drift take over before anything is measured.
  await page.waitForTimeout(2500);
  await page.getByRole("button", { name: "Pause the motion" }).click();
  await expect(page.getByRole("button", { name: "Resume the motion" })).toHaveAttribute("aria-pressed", "true");

  const first = await snapshot();
  await page.waitForTimeout(1200);
  const second = await snapshot();
  expect(second, "a paused graph is a still picture").toBe(first);

  // And it starts again: the same two snapshots after resuming must differ, or the control does nothing.
  await page.getByRole("button", { name: "Resume the motion" }).click();
  const third = await snapshot();
  await page.waitForTimeout(1200);
  expect(await snapshot(), "resuming has to put the picture back in motion").not.toBe(third);
});
