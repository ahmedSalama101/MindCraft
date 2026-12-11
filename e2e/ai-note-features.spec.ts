import { expect, test, type Page } from "@playwright/test";
import { answerConfirm, goToSection, noteRow, readWorkspace, seedNote } from "./helpers";

/**
 * The four AI features that were added together: a weekly review, suggested tags, near-duplicate merging and
 * translation.
 *
 * Two things are checked here that no unit test can see. First, that each one is off until its own switch is
 * turned on, and that its screen is not offered before then. Second, that the merge really does wait: the
 * dialog is answered with Cancel first, and nothing is written until the same pair is approved.
 */

const PLAN = "The launch plan says the budget is fixed for the quarter and the timeline is owned by the client team. ";

/** A key in sessionStorage is the "this session only" path, so no key is written to the device. */
async function withAI(page: Page, features: Record<string, boolean> = {}) {
  await page.addInitScript((flags) => {
    sessionStorage.setItem(
      "mindcraft:ai:v1",
      JSON.stringify({
        provider: "openai", apiKey: "test-key-not-a-real-one", baseUrl: "https://api.openai.com/v1",
        model: "gpt-4.1-mini", features: flags,
      }),
    );
  }, features);
}

/** Answers the model call itself, so no provider is contacted and the panel's own path is what is tested. */
async function replyWith(page: Page, text: string) {
  await page.route("**/v1/chat/completions", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: text } }] }),
    });
  });
}

const switchFor = (page: Page, name: string) => page.getByRole("switch", { name, exact: true });
const storedNote = (page: Page, title: string) => async () =>
  (await readWorkspace(page)).notes.some((note) => note.title === title && note.deletedAt === undefined);

test("every new feature is off, and says so until it is turned on", async ({ page }) => {
  await withAI(page);
  await seedNote(page, "Groceries", "# Groceries\n\n- [ ] buy milk\n");

  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Setup", exact: true }).click();

  for (const name of ["Weekly review", "Suggest tags", "Find duplicates", "Translate a note"]) {
    await expect(switchFor(page, name), name).toHaveAttribute("aria-checked", "false");
  }
  await expect(page.getByText("Off until you turn it on").first()).toBeVisible();
  // The tab is still drawn - a surface that hides itself looks like a surface that was never built - and it
  // opens on a screen that says it is off and offers the switch. What must not happen is a Review tab that
  // looks ready and sends note text the person never agreed to send.
  for (const name of ["Review", "Duplicates"]) {
    const tab = page.getByRole("button", { name, exact: true });
    await expect(tab, `${name} is drawn`).toHaveCount(1);
    await tab.click();
    await expect(page.getByTestId("ai-off-panel")).toContainText(`${name === "Review" ? "Weekly review" : "Find duplicates"} is off`);
    await expect(page.getByTestId("ai-off-turn-on")).toBeVisible();
    await page.getByRole("button", { name: "Setup", exact: true }).click();
  }
});

test("the weekly review is written from the week's notes and saved as a new note", async ({ page }) => {
  await withAI(page);
  await replyWith(page, '## This week\n\n- You planned the launch.\n\n## Still open\n\n- buy milk — from "Groceries"');
  await seedNote(page, "Groceries", "# Groceries\n\n- [ ] buy milk\n");

  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await switchFor(page, "Weekly review").click();
  await expect(switchFor(page, "Weekly review")).toHaveAttribute("aria-checked", "true");

  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expect(page.getByText(/notes? written this week/)).toBeVisible();
  // What the request will cost, before it is made.
  await expect(page.getByTestId("review-cost")).toHaveText(/^Will send \d+ notes?, ~[\d.]+k? tokens, to OpenAI$/);

  await page.getByRole("button", { name: "Write this week's review" }).click();
  await expect(page.getByText("You planned the launch.")).toBeVisible();
  await page.getByRole("button", { name: "Save as new note" }).click();
  await expect(noteRow(page, "Weekly review")).toBeVisible();
});

test("a merge is proposed, and nothing is created until that pair is approved", async ({ page }) => {
  await withAI(page);
  await replyWith(page, `# Merged launch plan\n\n## Plan\n\n${PLAN}`);
  await seedNote(page, "Launch plan one", `# Launch plan one\n\n${PLAN}First version.`);
  await seedNote(page, "Launch plan two", `# Launch plan two\n\n${PLAN}Second version.`);

  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await switchFor(page, "Find duplicates").click();
  await page.getByRole("button", { name: "Duplicates", exact: true }).click();

  // Finding them is local: no request has been answered for this step, and none is needed.
  await page.getByRole("button", { name: "Find near-duplicates" }).click();
  await expect(page.getByText(/alike/).first()).toBeVisible();

  await page.getByRole("button", { name: "Propose a merge" }).first().click();
  await expect(page.locator("textarea")).toHaveValue(/# Merged launch plan/);

  // The approval is asked for, and refused: nothing may be written.
  await page.getByRole("button", { name: "Create merged note…" }).click();
  await answerConfirm(page, "Cancel");
  await expect(page.locator("textarea")).toBeVisible();
  expect(await storedNote(page, "Merged launch plan")()).toBe(false);

  // Approving this pair is what creates it.
  await page.getByRole("button", { name: "Create merged note…" }).click();
  await answerConfirm(page, "Create merged note");
  await expect(noteRow(page, "Merged launch plan")).toBeVisible();
  await expect.poll(storedNote(page, "Merged launch plan")).toBe(true);

  // The originals are still there, and clearing them is a separate question.
  expect(await storedNote(page, "Launch plan one")()).toBe(true);
  expect(await storedNote(page, "Launch plan two")()).toBe(true);
  await page.getByRole("button", { name: "Move both to Trash…" }).click();
  await answerConfirm(page, "Cancel");
  expect(await storedNote(page, "Launch plan one")()).toBe(true);
});

test("a translation is offered as a second text, and the note it came from keeps its own words", async ({ page }) => {
  const ARABIC = "# ملاحظات المشروع\n\nالاجتماع يوم الأحد في الساعة العاشرة، وسنراجع الميزانية.";
  const ENGLISH = "# Project notes\n\nThe meeting is on Sunday at ten, and we will review the budget.";
  await withAI(page);
  await replyWith(page, ENGLISH);
  await seedNote(page, "ملاحظات المشروع", ARABIC);

  await noteRow(page, "ملاحظات المشروع").click();
  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await switchFor(page, "Translate a note").click();
  await page.getByRole("button", { name: "Note tools", exact: true }).click();

  // The direction is read from the note, so the one button says which way it goes.
  await page.getByRole("button", { name: "Translate to English" }).click();
  await expect(page.getByText("The meeting is on Sunday at ten")).toBeVisible();

  await page.getByRole("button", { name: "Save as new note" }).click();
  await expect(noteRow(page, "Project notes")).toBeVisible();
  await expect.poll(storedNote(page, "Project notes")).toBe(true);

  // The original is not rewritten: a translation is a second text, not a correction of the first.
  const original = (await readWorkspace(page)).notes.find((note) => note.title === "ملاحظات المشروع");
  expect(original?.content).toContain("الاجتماع يوم الأحد في الساعة العاشرة");
});
