import { expect, test } from "@playwright/test";
import { evidence, goToSection, openApp, scriptDialogs, seedNote, waitForWorkspace } from "./helpers";

/**
 * A fresh browser with no API key is the state he is actually in on the official site, and it used to show
 * four of the AI surfaces and hide the rest: Review and Duplicates were not drawn because their switches are
 * off, and hidden links said nothing at all in the graph. A surface that hides itself looks like a surface
 * that was never built. So every one of them is drawn, and the off ones say they are off and offer the switch.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

test("with no key and every switch off, all six AI tabs are there", async ({ page }) => {
  scriptDialogs(page);
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await goToSection(page, "ai");
  for (const name of ["Ask", "Draft", "Note tools", "Review", "Duplicates", "Setup"]) {
    const tab = page.getByRole("button", { name, exact: true });
    await expect(tab, name).toHaveCount(1);
  }
  await page.screenshot({ path: evidence("ai-surfaces-tabs.png") });

  // An off surface opens on a screen that says so, and the switch is right there.
  await page.getByRole("button", { name: "Review", exact: true }).click();
  const off = page.getByTestId("ai-off-panel");
  await expect(off).toBeVisible();
  await expect(off).toContainText("Weekly review is off");
  await expect(off).toContainText("nothing is sent anywhere");
  await page.screenshot({ path: evidence("ai-surfaces-off.png") });
  await page.getByTestId("ai-off-turn-on").click();
  // Turning it on from here opens the feature itself, not a settings page. With no key it lands on its own
  // "needs an API key" screen, which is still the feature, not the off panel.
  await expect(page.getByTestId("ai-off-panel")).toHaveCount(0);
  await expect(page.getByText(/weekly review needs an API key/i)).toBeVisible({ timeout: 10_000 });
});

test("the graph says hidden links are off and offers the switch", async ({ page }) => {
  scriptDialogs(page);
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await seedNote(page, "Two notes", "# Two notes\n\nsee [[Other]]\n");
  await seedNote(page, "Other", "# Other\n\nbody\n");
  await goToSection(page, "graph");
  const line = page.getByTestId("hidden-line");
  await expect(line).toContainText("Hidden links are off");
  await page.screenshot({ path: evidence("ai-surfaces-graph.png") });
  await page.getByTestId("hidden-turn-on").click();
  // Once on, the line says what it found (or that there is nothing yet) rather than disappearing.
  await expect(line).not.toContainText("Hidden links are off");
  // With the switch on, the line reports the real state: a count, "none found yet", or the index reason.
  await expect(line).toContainText(/Hidden links|index/);
});
