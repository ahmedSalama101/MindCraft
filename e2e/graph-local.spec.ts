import { expect, test } from "@playwright/test";
import { goToSection, newNote, openApp, uniqueTitle, waitForWorkspace } from "./helpers";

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
  const depth = page.getByLabel("Graph depth");
  await expect(depth).toBeVisible();

  // Depth 0 is the whole notebook: no local line, and the canvas is up.
  await expect(page.locator("canvas")).toBeVisible();
  await expect(page.getByText(/within \d+ links?/)).toHaveCount(0);

  await depth.fill("1");
  const local = page.getByText(/within 1 link$/);
  await expect(local, "the local view has to say what it is showing").toBeVisible();
  await expect(local).toHaveText("3 notes within 1 link");

  // The leaves link to nothing, so one more link out adds nobody.
  await depth.fill("2");
  await expect(page.getByText(/within 2 links$/)).toHaveText("3 notes within 2 links");

  // Zoom is a real transform, and the percentage is what a person can read back.
  const zoom = page.getByText(/^\d+%$/);
  await expect(zoom).toHaveText("100%");
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(zoom, "zooming in has to change the scale, not just the label").toHaveText("125%");
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect(zoom).toHaveText("100%");
  await page.getByRole("button", { name: "Zoom out" }).click();
  await page.getByRole("button", { name: "Zoom out" }).click();
  await expect(zoom).toHaveText("64%");

  // Fit puts the whole local picture back on screen whatever the zoom was.
  await page.getByRole("button", { name: "Fit" }).click();
  await expect(zoom).not.toHaveText("64%");

  // Back to the whole notebook.
  await depth.fill("0");
  await expect(page.getByText(/within \d+ links?/)).toHaveCount(0);
});
