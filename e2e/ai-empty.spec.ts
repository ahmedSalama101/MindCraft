import { expect, test, type Page } from "@playwright/test";
import { evidence, goToSection, openApp, scriptDialogs, seedNote, waitForWorkspace } from "./helpers";

/**
 * What Ask says when it finds nothing.
 *
 * "Not in your notes" is a judgement about his notebook, and it belongs to the answer model, which only makes
 * it after reading notes. When the search finds nothing there is nothing to judge, so the panel says what it
 * searched, whether it searched by meaning, and what he can do next. He read the old sentence as the app
 * claiming his imported notes were not there.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

async function withKey(page: Page) {
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "mindcraft:ai:v1",
      JSON.stringify({ provider: "openai", apiKey: "test-key-not-a-real-one", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" }),
    );
  });
}

test("with no matching note, the panel says what it searched and offers a next step", async ({ page }) => {
  scriptDialogs(page);
  await withKey(page);
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await seedNote(page, "Budget review", "# Budget review\n\nWe decided the budget for the year is set in March.\n");
  await goToSection(page, "ai");
  const box = page.getByPlaceholder("Ask your notes");
  await box.fill("quasar telemetry calibration");
  await page.getByRole("button", { name: "Send", exact: true }).click();

  const empty = page.getByTestId("ask-empty");
  await expect(empty).toBeVisible({ timeout: 15_000 });
  await expect(empty).toContainText("searched this space in English for notes matching your question");
  await expect(empty).toContainText("nothing was sent to the model");
  // The meaning index is not built in this browser, and the empty answer says so instead of leaving him to guess.
  await expect(empty).toContainText("Meaning search is off for this space");
  await expect(empty.getByTestId("empty-setup-meaning")).toBeVisible();
  await expect(empty.getByRole("button", { name: "Try different words" })).toBeVisible();
  await expect(empty.getByRole("button", { name: "Ask my 3 latest notes" })).toBeVisible();
  await expect(empty).not.toContainText("Not in your notes");
  await page.screenshot({ path: evidence("ask-empty.png") });
});
