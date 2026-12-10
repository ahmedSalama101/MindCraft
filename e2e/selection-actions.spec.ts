import { expect, test, type Page } from "@playwright/test";
import { bodyField, caretTo, expectBodyText, openNote, scriptDialogs, seedNote } from "./helpers";

/**
 * The editor acting on a selection: the bar under the note, what it says in each of its states, and the one
 * thing that must never happen - the note changing on the model's word alone.
 *
 * The model call is answered by the test, so the app's own path is what is under test: the prompt it sends,
 * the result it shows, and the guarded edit behind Replace. No provider is contacted.
 */
const BODY = "The flat costs nine thousand a month before food, once the bills and the service charge are added.";

test.use({ viewport: { width: 1280, height: 900 }, serviceWorkers: "block" });

/** A key in sessionStorage is the "this session only" path, so nothing is written to the device. */
async function withConfig(page: Page, config: Record<string, unknown>) {
  await page.addInitScript((value) => sessionStorage.setItem("mindcraft:ai:v1", JSON.stringify(value)), config);
}

const base = { provider: "openai", apiKey: "test-key-not-a-real-one", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" };

test("a selection offers the actions, shows the result, and replaces it only when he presses Replace", async ({ page }) => {
  scriptDialogs(page);
  await withConfig(page, { ...base, features: { selection: true } });
  await page.route("**/v1/chat/completions", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: "About nine thousand a month." } }] }),
    });
  });

  await seedNote(page, "Flat costs", BODY);
  await openNote(page, "Flat costs");
  await expect(bodyField(page)).toBeVisible();

  // Nothing is offered until something is selected.
  await expect(page.locator("[data-selection-actions]")).toHaveCount(0);
  await caretTo(page, 0, BODY.length);
  const bar = page.locator("[data-selection-actions]");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("Selection");

  await page.getByRole("button", { name: "Summarize", exact: true }).click();
  await expect(bar.getByText("About nine thousand a month.")).toBeVisible();
  // The result is a suggestion: the note still says what he wrote.
  await expectBodyText(page, BODY);

  await page.getByRole("button", { name: "Replace selection" }).click();
  await expectBodyText(page, "About nine thousand a month.");
  // Replacing is the end of it: the bar closes and the note keeps nothing else from the exchange.
  await expect(page.locator("[data-selection-actions]")).toHaveCount(0);
});

test("the bar stays away until he turns it on", async ({ page }) => {
  scriptDialogs(page);
  await withConfig(page, base);
  await seedNote(page, "Flat costs", BODY);
  await openNote(page, "Flat costs");
  await expect(bodyField(page)).toBeVisible();
  await caretTo(page, 0, BODY.length);
  await expect(page.locator("[data-selection-actions]")).toHaveCount(0);
});

test("with the switch on and no key, it says what it needs and sends nothing", async ({ page }) => {
  scriptDialogs(page);
  await withConfig(page, { ...base, apiKey: "", features: { selection: true } });
  let called = false;
  await page.route("**/v1/chat/completions", async (route) => {
    called = true;
    await route.fulfill({ status: 500, body: "{}" });
  });
  await seedNote(page, "Flat costs", BODY);
  await openNote(page, "Flat costs");
  await caretTo(page, 0, BODY.length);
  const bar = page.locator("[data-selection-actions]");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("need an API key");
  await expect(page.getByRole("button", { name: "Set up AI" })).toBeVisible();
  expect(called).toBe(false);
});
