import { expect, test, type Page } from "@playwright/test";
import { evidence, goToSection, noteRow, readWorkspace, seedNote } from "./helpers";

/**
 * The assistant writing a note into the space.
 *
 * Ahmed's rule (Dec 2026): it may write notes when he needs it, the notes must be visibly its own so he can
 * edit or delete them, and it never overwrites or silently edits an existing note. What is checked here is
 * exactly that, through the app rather than the module: off until the switch is on, nothing written until he
 * presses Save, a name that is taken becomes a new note beside the old one, and the note that lands says who
 * wrote it in the list and in the editor.
 */

const BUDGET = "The budget is fixed for the quarter. The timeline is owned by the client team.\n";
const ANSWER = "The budget is fixed for the quarter, and the client team owns the timeline [1].";
const WRITTEN = "# Budget and timeline\n\n- The budget is fixed for the quarter.\n- The client team owns the timeline.\n";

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

/** The model, answered here: the system prompt decides which of the two replies this call gets, so the ask
 *  and the write are both exercised without contacting a provider. */
async function fakeModel(page: Page, written = WRITTEN, answer = ANSWER) {
  await page.route("**/v1/chat/completions", async (route) => {
    const body = route.request().postData() ?? "";
    const isWrite = body.includes("You write one Markdown note");
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({ choices: [{ message: { role: "assistant", content: isWrite ? written : answer } }] }),
    });
  });
}

const switchFor = (page: Page, name: string) => page.getByRole("switch", { name, exact: true });

async function ask(page: Page, question: string) {
  await goToSection(page, "ai");
  // The panel remembers the tab it was left on, so the Ask tab is chosen rather than assumed.
  const askTab = page.getByRole("button", { name: "Ask", exact: true });
  if (await askTab.isVisible()) await askTab.click();
  const box = page.getByPlaceholder("Ask your notes");
  await expect(box).toBeVisible();
  await box.fill(question);
  await page.getByRole("button", { name: "Send", exact: true }).click();
  await expect(
    page.getByTestId("write-as-note").or(page.getByText("Writing notes is off.")).or(page.getByTestId("write-not-offered")),
  ).toBeVisible({ timeout: 20_000 });
}

test("writing is off until its switch is on, and says so where it would be used", async ({ page }) => {
  await withAI(page);
  await fakeModel(page);
  await seedNote(page, "Budget review", `# Budget review\n\n${BUDGET}`);

  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  await expect(switchFor(page, "Write notes")).toHaveAttribute("aria-checked", "false");

  await ask(page, "budget timeline");
  await expect(page.getByText("Writing notes is off.")).toBeVisible();
  await expect(page.getByTestId("write-as-note")).toHaveCount(0);

  // The offer turns it on in place: the switch is the only permission, and nothing was sent to get here.
  await page.getByRole("button", { name: "Turn it on" }).click();
  await expect(page.getByTestId("write-as-note")).toBeVisible();
});

test("a note is written from the answer, marked as the assistant's, and nothing is written until Save", async ({ page }) => {
  await withAI(page, { write: true });
  await fakeModel(page);
  await seedNote(page, "Budget review", `# Budget review\n\n${BUDGET}`);
  const before = (await readWorkspace(page)).notes.length;

  await ask(page, "budget timeline");
  await page.getByTestId("write-as-note").click();

  // The preview names the note it will make, and the device is untouched until Save.
  const preview = page.getByTestId("written-preview");
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await expect(preview).toContainText("Budget and timeline");
  await expect(preview).toContainText("marked as written by the assistant");
  expect((await readWorkspace(page)).notes.length, "nothing is on the device before the press").toBe(before);

  await page.getByTestId("save-written").click();
  await expect
    .poll(async () => (await readWorkspace(page)).notes.find((n) => n.title === "Budget and timeline")?.content ?? "", { timeout: 15_000 })
    .toContain("The budget is fixed for the quarter.");

  // Who wrote it travels with the note, and the list says so on the row itself.
  const stored = (await readWorkspace(page)).notes.find((n) => n.title === "Budget and timeline") as unknown as { writtenBy?: string };
  expect(stored.writtenBy).toBe("ai");
  await goToSection(page, "notes");
  const row = noteRow(page, "Budget and timeline");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("AI");

  // And the editor says it where the note's own facts are, with the author in the properties bar.
  await row.click();
  await expect(page.getByTestId("ai-author")).toHaveText("written by the assistant");
});

test("an answer that is a refusal is never offered as a note, and cannot be written", async ({ page }) => {
  await withAI(page, { write: true });
  await fakeModel(page, WRITTEN, "Not in your notes");
  await seedNote(page, "Budget review", `# Budget review\n\n${BUDGET}`);

  await ask(page, "budget timeline");
  // The button is not offered, and the panel says why instead of leaving a dead end.
  await expect(page.getByTestId("write-not-offered")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("write-as-note")).toHaveCount(0);
  await expect(page.getByTestId("write-not-offered")).toContainText("nothing in this answer to make a note from");
  const notes = (await readWorkspace(page)).notes;
  expect(notes.filter((n) => n.content.includes("Not in your notes")), "no note was written").toHaveLength(0);
});

test("an answer that cites nothing is not offered as a note either", async ({ page }) => {
  await withAI(page, { write: true });
  await fakeModel(page, WRITTEN, "The budget is probably fine this quarter.");
  await seedNote(page, "Budget review", `# Budget review\n\n${BUDGET}`);

  await ask(page, "budget timeline");
  await expect(page.getByTestId("write-not-offered")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("write-not-offered")).toContainText("not grounded in your notes");
  await expect(page.getByTestId("write-as-note")).toHaveCount(0);
});

test("a name that is taken becomes a new note beside the old one, and the old one is untouched", async ({ page }) => {
  await withAI(page, { write: true });
  await fakeModel(page, "# Budget review\n\nThe assistant's own version of the budget.\n");
  await seedNote(page, "Budget review", `# Budget review\n\n${BUDGET}`);

  await ask(page, "budget timeline");
  await page.getByTestId("write-as-note").click();
  const preview = page.getByTestId("written-preview");
  await expect(preview).toBeVisible({ timeout: 20_000 });
  await expect(preview).toContainText("There is already a note called “Budget review”");
  await expect(preview).toContainText("Budget review 2");

  await page.getByTestId("save-written").click();
  await expect.poll(async () => (await readWorkspace(page)).notes.some((n) => n.title === "Budget review 2"), { timeout: 15_000 }).toBe(true);
  const workspace = await readWorkspace(page);
  const original = workspace.notes.find((n) => n.title === "Budget review");
  expect(original?.content, "the note that was already here did not change").toBe(`# Budget review\n\n${BUDGET}`);
  expect((workspace.notes.find((n) => n.title === "Budget review 2") as unknown as { writtenBy?: string }).writtenBy).toBe("ai");
});

/** The two screens he will judge, at a phone's size. Run with AI_SHOTS=1. */
test.describe("screenshots for review", () => {
  test.skip(!process.env.AI_SHOTS, "screenshots are taken on demand");
  test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  test("the write offer, the preview, and the note it made", async ({ page }) => {
    await withAI(page, { write: true });
    await fakeModel(page);
    await seedNote(page, "Budget review", `# Budget review\n\n${BUDGET}`);
    await ask(page, "budget timeline");
    await page.waitForTimeout(300);
    await page.screenshot({ path: evidence("ai-1-offer.png") });

    await page.getByTestId("write-as-note").click();
    await expect(page.getByTestId("written-preview")).toBeVisible({ timeout: 20_000 });
    await page.waitForTimeout(200);
    await page.screenshot({ path: evidence("ai-2-preview.png") });

    await page.getByTestId("save-written").click();
    await page.waitForTimeout(600);
    await page.screenshot({ path: evidence("ai-3-saved.png") });
    await goToSection(page, "notes");
    await page.waitForTimeout(300);
    await page.screenshot({ path: evidence("ai-4-list.png") });
    await noteRow(page, "Budget and timeline").click();
    await page.waitForTimeout(400);
    await page.screenshot({ path: evidence("ai-5-note.png") });
  });
});
