import { expect, test } from "@playwright/test";
import { goToSection, newNote, openApp, readWorkspace, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * The graph's node list is derived from every note's content, and it is only built while the graph tab
 * is on screen: that is what keeps a keystroke on the notes tab from rescanning the whole workspace.
 *
 * A gated derived value has one way to go wrong that a person would see: it comes back stale. So this
 * asserts the outcome after the gate has been closed and reopened, with a note written while it was
 * closed - the graph must show the workspace as it is now, not as it was when the tab was last open.
 *
 * It fails on a build that returns a cached list instead of recomputing when the tab is opened again.
 */
test("the graph still draws every note after switching away and back", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");
  // The notebook the app opens on, read the same way the rest of the suite reads it: the open space's own
  // record, not the legacy `workspace` key, which after the spaces migration only holds a mirror.
  const seeded = (await readWorkspace(page)).notes.length;

  const countLine = page.getByText(/\d+ of \d+ notes/);

  await goToSection(page, "Graph");
  await expect(countLine).toHaveText(new RegExp(`^${seeded} of ${seeded} notes`));
  await expect(page.locator("canvas")).toBeVisible();

  // Write while the graph is closed, which is when its node list is not being built.
  await goToSection(page, "Notes");
  const title = uniqueTitle("Graph after switch");
  await newNote(page, title, "a note written while the graph was closed");

  await goToSection(page, "Graph");
  await expect(countLine).toHaveText(new RegExp(`^${seeded + 1} of ${seeded + 1} notes`));
  await expect(page.locator("canvas")).toBeVisible();
});

/**
 * An embed is a link, so it is an edge: the note that embeds another depends on it exactly as much as one
 * that names it with a plain link. The canvas has no DOM to ask, so the edge is read back through the
 * local graph's count, which is what a person reads to know what the picture is showing.
 */
test("an embed draws an edge, so the local graph reaches the embedded note", async ({ page }) => {
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");

  const leaf = uniqueTitle("Embedded leaf");
  await newNote(page, leaf, "no links here at all\n");
  const hub = uniqueTitle("Embedding hub");
  await newNote(page, hub, `![[${leaf}]]\n`);

  await goToSection(page, "Graph");
  // The depth control moved into the graph sheet, so the sheet has to be open before the slider exists.
  await page.getByRole("button", { name: "Graph controls" }).click();
  await page.getByLabel("Graph depth").fill("1");
  await page.getByRole("button", { name: "Done" }).click();
  await expect(page.getByText(/within 1 link$/)).toHaveText("2 notes within 1 link");
});
