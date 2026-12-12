import { expect, test } from "@playwright/test";
import { evidence, goToSection, openApp, reloadApp, scriptDialogs, seedAIConfig, seedNote, waitForWorkspace } from "./helpers";

/**
 * One model setting used to do every job. This is the promise that replaced it: a model named for a job is the
 * model that job sends, and the app says which model answered.
 *
 * The provider is stubbed at the network layer, so what is asserted is the request the app really makes: its
 * URL carries the model id. A test that read the settings back would prove only that a string was stored.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

const GEMINI = "https://generativelanguage.googleapis.com/v1beta";

test("a model named for one job is the model that job sends", async ({ page }) => {
  scriptDialogs(page);
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await seedNote(page, "Shopping list", "# Shopping list\n\nmilk, bread, olives\n");
  // A keyed install with one override: answering gets its own model, everything else keeps the chat model.
  await seedAIConfig(page, {
    provider: "gemini",
    apiKey: "test-key-123",
    baseUrl: GEMINI,
    model: "gemini-3.5-flash-lite",
    remember: true,
    features: { ask: true },
    models: { ask: "gemini-2.5-pro" },
  });
  await reloadApp(page);

  const asked: string[] = [];
  await page.route(`${GEMINI}/**`, async (route) => {
    asked.push(route.request().url());
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ candidates: [{ content: { parts: [{ text: "The list has milk, bread and olives." }] } }] }),
    });
  });

  await goToSection(page, "ai");
  await page.getByPlaceholder("Ask your notes").fill("what is on my shopping list?");
  await page.getByRole("button", { name: "Send", exact: true }).click();

  const sent = page.getByTestId("sent-line").last();
  await expect(sent).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: evidence("ai-models-1-answer.png") });

  // The request carried the model named for answering, not the chat model.
  expect(asked.length, "the answer asked the provider").toBeGreaterThan(0);
  expect(asked.some((url) => url.includes("models/gemini-2.5-pro:generateContent")), asked.join("\n")).toBe(true);
  expect(asked.some((url) => url.includes("gemini-3.5-flash-lite")), "the chat model was not used for the answer").toBe(false);
  // And the answer says which model wrote it, not only which company received it.
  await expect(sent).toContainText("gemini-2.5-pro");

  // The settings screen reports the same thing, from the same resolver.
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await expect(page.getByTestId("ai-role-model-answer")).toHaveText("gemini-2.5-pro");
  await expect(page.getByTestId("ai-role-model-quick")).toHaveText("gemini-3.5-flash-lite");
  await page.getByTestId("ai-role-answer").scrollIntoViewIfNeeded();
  await page.screenshot({ path: evidence("ai-models-2-table.png") });
});
