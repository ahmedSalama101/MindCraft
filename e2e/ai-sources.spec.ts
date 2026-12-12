import { expect, test, type Page } from "@playwright/test";
import { answerConfirm, bodyField, goToSection, openEditorMenu, scriptDialogs, seedNote, waitForWorkspace } from "./helpers";

/**
 * The four states the retrieval design promised a picture of, at the size the owner actually uses: 390x844.
 *
 * Each test drives the real exported app and answers the model call itself, so the panel's own path is what
 * is under test: retrieval, the prompt it builds, the citation check, the source rows and the line that says
 * where the notes went. No provider is contacted.
 */

const BUDGET = "# Budget review\n\n## March\n\nWe decided the budget for the year is set in March, after the review. The team agreed to keep the tooling budget flat.\n\n## April\n\nNothing decided yet.\n";
const ROADMAP = "# Roadmap\n\n## Phase 2\n\nThe roadmap says retrieval lands in Phase 2, with citations required on every answer.\n";

const ANSWER = "The budget for the year is set in March, after the review [1]. Retrieval lands in Phase 2 with citations on every answer [2].";

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 });

/** Answers the model call with a fixed completion, so the panel's own work is what the picture shows. */
async function answerWith(page: Page, text: string) {
  await page.route("**/v1/chat/completions", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: text } }] }),
    });
  });
}

/** A key in sessionStorage is the "this session only" path, so nothing is written to the device. */
async function withKey(page: Page) {
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "mindcraft:ai:v1",
      JSON.stringify({ provider: "openai", apiKey: "test-key-not-a-real-one", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" }),
    );
  });
}

async function ask(page: Page, question: string) {
  await goToSection(page, "ai");
  const box = page.getByPlaceholder("Ask your notes");
  await expect(box).toBeVisible();
  await box.fill(question);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}

test("an answer built from the notes, with the sources and where they went", async ({ page }, testInfo) => {
  scriptDialogs(page);
  await withKey(page);
  await answerWith(page, ANSWER);
  await seedNote(page, "Budget review", BUDGET);
  await seedNote(page, "Roadmap", ROADMAP);

  await ask(page, "budget review roadmap");

  await expect(page.getByText("Sources", { exact: true })).toBeVisible();
  await expect(page.locator('[data-source-state="ok"]')).toHaveCount(2);
  // The line the owner asked for: how many notes, how much text, and which provider received it - and the
  // model, because which model answered is what a person needs when an answer reads worse than the last one.
  await expect(page.getByTestId("sent-line")).toHaveText(/^Sent 2 notes, ~\d+ tokens, to OpenAI \(gpt-4\.1-mini\)$/);
  await page.screenshot({ path: testInfo.outputPath("ai-1-answer-with-sources.png") });
});

test("nothing matched, so nothing was sent, and the two ways forward are offered", async ({ page }, testInfo) => {
  scriptDialogs(page);
  await withKey(page);
  await answerWith(page, ANSWER);
  await seedNote(page, "Budget review", BUDGET);

  await ask(page, "quantum chromodynamics lattice spacing");

  // The sentence names the space it searched, so it is matched for what it promises: the search, and that
  // nothing left the device.
  await expect(page.getByText(/searched this space in .+ for notes matching your question and found none, so nothing was sent to the model/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Ask my 3 latest notes" })).toBeVisible();
  await expect(page.getByTestId("sent-line")).toHaveCount(0);
  await page.screenshot({ path: testInfo.outputPath("ai-2-no-results.png") });
});

test("a source whose note changed says so, and stays under the answer", async ({ page }, testInfo) => {
  scriptDialogs(page);
  await withKey(page);
  await answerWith(page, ANSWER);
  await seedNote(page, "Budget review", BUDGET);
  await seedNote(page, "Roadmap", ROADMAP);

  await ask(page, "budget review roadmap");
  await expect(page.locator('[data-source-state="ok"]')).toHaveCount(2);

  // Open the first source, which is what a person does next, and change the note while the answer is open.
  await page.locator('[data-source-state="ok"]').filter({ hasText: "Budget review" }).first().click();
  const body = bodyField(page);
  await expect(body).toBeVisible();
  await body.fill(BUDGET.replace("keep the tooling budget flat", "raise the tooling budget by ten percent"));
  await waitForWorkspace(page, (w) => w.notes.some((n) => n.content.includes("ten percent")), "the edited source note");

  await page.getByRole("button", { name: "Back to notes" }).click();
  await goToSection(page, "ai");

  await expect(page.locator('[data-source-state="changed"]').first()).toBeVisible();
  await expect(page.getByText(/changed since/).first()).toBeVisible();
  // The quote is still there: the answer does not lose a source because the note moved on.
  await expect(page.locator('[data-source-state="changed"]').first()).toContainText("We decided the budget for the year");
  await page.screenshot({ path: testInfo.outputPath("ai-3-source-changed.png") });
});

test("a source whose note went to the Trash says so instead of vanishing", async ({ page }, testInfo) => {
  scriptDialogs(page);
  await withKey(page);
  await answerWith(page, ANSWER);
  await seedNote(page, "Budget review", BUDGET);
  await seedNote(page, "Roadmap", ROADMAP);

  await ask(page, "budget review roadmap");
  await expect(page.locator('[data-source-state="ok"]')).toHaveCount(2);

  await page.locator('[data-source-state="ok"]').filter({ hasText: "Budget review" }).first().click();
  await openEditorMenu(page);
  await page.getByRole("button", { name: "Move to Trash", exact: true }).click();
  await answerConfirm(page, "Move to Trash");
  await waitForWorkspace(page, (w) => w.notes.some((n) => n.deletedAt !== undefined), "the note in the trash");

  await goToSection(page, "ai");
  await expect(page.locator('[data-source-state="trashed"]').first()).toBeVisible();
  await expect(page.getByText("in Trash").first()).toBeVisible();
  await page.screenshot({ path: testInfo.outputPath("ai-4-source-in-trash.png") });
});
