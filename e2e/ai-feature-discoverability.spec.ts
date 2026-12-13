import { expect, test, type Page } from "@playwright/test";
import { goToSection, openNote, seedNote, setMode } from "./helpers";

const AR = "# قائمة المشتريات\n\n- [ ] أشتري اللبن\n- [ ] أكلم السباك\n";

async function withAI(page: Page, translate: boolean) {
  await page.addInitScript((on) => {
    sessionStorage.setItem("mindcraft:ai:v1", JSON.stringify({
      provider: "openai", apiKey: "test-key-not-a-real-one", baseUrl: "https://api.openai.com/v1",
      model: "gpt-4.1-mini", features: { translate: on },
    }));
  }, translate);
}

test("translate off: the row is still offered, and one tap turns it on", async ({ page }) => {
  await withAI(page, false);
  await seedNote(page, "Groceries", "# Groceries\n\n- [ ] buy milk\n");
  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Note tools", exact: true }).click();
  await page.locator("select").selectOption({ label: "Groceries" });
  await expect(page.getByRole("button", { name: "Translate to العربية" })).toHaveCount(0);
  await expect(page.getByText("Translation", { exact: true })).toBeVisible();
  await page.screenshot({ path: "/tmp/shots/9-translate-off.png" });
  await page.getByRole("button", { name: "Turn on" }).last().click();
  await expect(page.getByRole("button", { name: "Translate to العربية" })).toBeVisible();
});

test("translate on: offered from the AI tab and from the note's own AI sheet", async ({ page }) => {
  await withAI(page, true);
  await seedNote(page, "Groceries", "# Groceries\n\n- [ ] buy milk\n");
  await seedNote(page, "مشتريات", AR);

  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Note tools", exact: true }).click();
  await page.locator("select").selectOption({ label: "Groceries" });
  await expect(page.getByRole("button", { name: "Translate to العربية" })).toBeVisible();
  await page.locator("select").selectOption({ label: "مشتريات" });
  await expect(page.getByRole("button", { name: "Translate to English" })).toBeVisible();
  await page.screenshot({ path: "/tmp/shots/7-translate-note-tools.png" });

  await page.getByRole("button", { name: "Back to notes", exact: true }).click();
  await openNote(page, "Groceries");
  await setMode(page, "read");
  await page.getByRole("button", { name: "AI assist" }).click();
  await expect(page.getByRole("button", { name: "Translate to العربية" })).toBeVisible();
  await page.screenshot({ path: "/tmp/shots/8-translate-editor.png" });
});
