import { expect, test, type Page } from "@playwright/test";
import { evidence, goToSection, openApp, scriptDialogs, seedNote, waitForWorkspace } from "./helpers";

/**
 * A question in one language, notes in the other.
 *
 * The word search matches words, so "ميزانية" and "budget" never meet, and his notebook is mixed. These four
 * cases are the ones he lives in: Arabic over Arabic, Arabic over English, English over Arabic, and a note
 * that holds both languages. What is checked is what the panel sends and what it says: the bridge call is
 * answered here, so no provider is contacted.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

const EN_BUDGET = "# Grocery budget\n\nThe grocery budget is 4000 EGP every month, and transport is 1200 EGP.\n";
const AR_BUDGET = "# ميزانية البقالة\n\nخصصت 4000 جنيه للبقالة كل شهر، والمواصلات 1200 جنيه.\n";
const MIXED = "# Budget ميزانية\n\nGrocery budget: 4000 EGP. ميزانية البقالة 4000 جنيه.\n";

async function withKey(page: Page) {
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "mindcraft:ai:v1",
      JSON.stringify({ provider: "openai", apiKey: "test-key-not-a-real-one", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" }),
    );
  });
}

/** The provider, answered here: the bridge call is recognised by its system prompt, and the answer call by
 *  everything else. Both are recorded so the test can say what was asked. */
async function model(page: Page, bridgeReply: string, answer = "The grocery budget is 4000 EGP [1].") {
  const asked: string[] = [];
  await page.route("**/v1/chat/completions", async (route) => {
    const body = route.request().postData() ?? "";
    const isBridge = body.includes("You turn one search query into the words a note would use");
    asked.push(isBridge ? `bridge:${body.slice(body.indexOf("QUERY:"))}` : "answer");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: isBridge ? bridgeReply : answer } }] }),
    });
  });
  return asked;
}

async function ask(page: Page, question: string) {
  await goToSection(page, "ai");
  await page.getByPlaceholder("Ask your notes").fill(question);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

test("an Arabic question over Arabic notes needs no bridge", async ({ page }) => {
  scriptDialogs(page);
  await withKey(page);
  const asked = await model(page, "grocery budget");
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await seedNote(page, "ميزانية البقالة", AR_BUDGET);

  await ask(page, "ما هي ميزانية البقالة");
  await expect(page.getByText("Sources", { exact: true })).toBeVisible({ timeout: 20_000 });
  expect(asked.filter((a) => a.startsWith("bridge:")), "the words already matched").toHaveLength(0);
  await expect(page.getByTestId("bridged-line")).toHaveCount(0);
});

test("an Arabic question over English notes is bridged, and says so", async ({ page }) => {
  scriptDialogs(page);
  await withKey(page);
  const asked = await model(page, "grocery budget");
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await seedNote(page, "Grocery budget", EN_BUDGET);

  await ask(page, "ما هي ميزانية البقالة");
  await expect(page.getByTestId("bridged-line")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("bridged-line")).toContainText("English");
  await expect(page.getByText("Sources", { exact: true })).toBeVisible();
  expect(asked.some((a) => a.startsWith("bridge:")), "the bridge was asked").toBe(true);
  await page.screenshot({ path: evidence("lang-2-arabic-over-english.png") });
});

test("an English question over Arabic notes is bridged the other way", async ({ page }) => {
  scriptDialogs(page);
  await withKey(page);
  await model(page, "ميزانية البقالة");
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await seedNote(page, "ميزانية البقالة", AR_BUDGET);

  await ask(page, "what is the grocery budget");
  await expect(page.getByTestId("bridged-line")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("bridged-line")).toContainText("Arabic");
  await expect(page.getByText("Sources", { exact: true })).toBeVisible();
  await page.screenshot({ path: evidence("lang-3-english-over-arabic.png") });
});

test("a note that holds both languages answers either way", async ({ page }) => {
  scriptDialogs(page);
  await withKey(page);
  await model(page, "ميزانية البقالة");
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await seedNote(page, "Budget ميزانية", MIXED);

  await ask(page, "what is the grocery budget");
  await expect(page.getByText("Sources", { exact: true })).toBeVisible({ timeout: 20_000 });
});

test("when the bridge finds nothing either, the empty answer says what it searched", async ({ page }) => {
  scriptDialogs(page);
  await withKey(page);
  await model(page, "quasar telemetry");
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the first-run notes");
  await seedNote(page, "Grocery budget", EN_BUDGET);

  await ask(page, "ما هي ميزانية البقالة");
  const empty = page.getByTestId("ask-empty");
  await expect(empty).toBeVisible({ timeout: 20_000 });
  await expect(empty).toContainText("Arabic and English");
  await expect(empty).toContainText("nothing was sent to the model");
  await page.screenshot({ path: evidence("lang-4-nothing-anywhere.png") });
});
