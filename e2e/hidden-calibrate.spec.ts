import { expect, test, type Page } from "@playwright/test";
import { answerConfirm, evidence, goToSection, seedNote, waitForWorkspace } from "./helpers";

/**
 * Measuring the hidden-links line, on the model this device actually uses.
 *
 * A threshold belongs to the model it was measured on, so a provider the app has no number for gets no lines
 * and a button instead: it measures on the person's own key, says how many requests that costs, shows the
 * number it measured, and turns the lines on. Everything is answered here, so no provider is contacted.
 */
test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

const A = "# Workshop details\n\nThe training session is on Thursday at nine in the morning.";
const B = "# Workshop notes\n\nThe session runs Thursday morning at 9am in the same room.";

const near = [1, 0, ...Array<number>(1534).fill(0)];
const far = [0, 1, ...Array<number>(1534).fill(0)];

/** Answers the OpenAI embeddings endpoint: index builds get vectors that make the two notes similar, and the
 *  calibration gets one close pair and one distant pair alternately, which is a model that separates them. */
async function routeEmbeddings(page: Page) {
  let call = 0;
  await page.route("https://api.openai.com/v1/embeddings", async (route) => {
    const body = route.request().postDataJSON() as { input: string[] | string };
    const inputs = Array.isArray(body.input) ? body.input : [body.input];
    let vectors: number[][];
    if (inputs.length === 2 && inputs[0] !== inputs[1] && !inputs[0].includes("Workshop")) {
      // A calibration pair: the module asks the pairs that should link first, then the ones that must not, so
      // this model separates them perfectly, which is what a working model looks like.
      vectors = call < 10 ? [near, near] : [near, far];
      call += 1;
    } else {
      vectors = inputs.map((t) => (t.includes("Thursday") || t.includes("Workshop") ? near : far));
    }
    await route.fulfill({ json: { data: vectors.map((embedding, index) => ({ embedding, index })), model: "text-embedding-3-large" } });
  });
}

test("an unmeasured model offers the measurement, says its cost, and turns the links on with the number", async ({ page }) => {
  await routeEmbeddings(page);
  await page.addInitScript(() => {
    sessionStorage.setItem(
      "mindcraft:ai:v1",
      JSON.stringify({ provider: "openai", apiKey: "test-key-not-a-real-one", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1-mini" }),
    );
  });
  await seedNote(page, "Workshop details", A);
  await seedNote(page, "Workshop notes", B);
  await waitForWorkspace(page, (w) => w.notes.length >= 2, "the two notes");

  // Build the index, which is what gives the space a model to measure.
  await goToSection(page, "ai");
  await page.getByRole("button", { name: "Setup", exact: true }).click();
  const section = page.getByRole("region", { name: "Semantic search" });
  await section.getByRole("button", { name: "Build semantic index" }).click();
  await answerConfirm(page, "Send and build");
  await expect(section.getByText("Semantic index is ready.")).toBeVisible({ timeout: 30_000 });

  await goToSection(page, "graph");
  const line = page.getByTestId("hidden-line");
  await expect(line).toContainText("Hidden links are off");
  await page.getByTestId("hidden-turn-on").click();

  // Unmeasured: the reason, and the way to measure it, with what it costs.
  await expect(line).toContainText("have not been measured for openai text-embedding-3-large");
  const button = page.getByTestId("hidden-calibrate-run");
  await expect(button).toBeVisible();
  await expect(page.getByTestId("hidden-calibrate")).toContainText("19 short requests to your provider, once");
  await page.screenshot({ path: evidence("hidden-1-measure-offer.png") });

  await button.click();
  await expect(page.getByTestId("hidden-calibrate-result")).toContainText("Measured at", { timeout: 60_000 });
  await expect(page.getByTestId("hidden-calibrate-result")).toContainText("text-embedding-3-large");
  // The lines are on, with the number that was measured.
  await expect(line).toContainText(/Hidden links: \d+/);
  await page.screenshot({ path: evidence("hidden-2-measured.png") });
});
