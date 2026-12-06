import { expect, test, type Page } from "@playwright/test";
import { goToSection, newNote, openApp, openNote, uniqueTitle } from "./helpers";

/** Diagrams from a ```mermaid fence, in the real built app.
 *
 *  What these tests are for: the fence draws a diagram instead of showing code, the diagram is legible in
 *  both themes, a source mermaid cannot read falls back to the code block with a reason and leaves the
 *  note readable, and mermaid is not fetched by a note that has no diagram in it. The policy is the one
 *  the production build serves: these run against `out/`, where scripts/csp.mjs has already injected it. */

const DIAGRAM = [
  "# A flow",
  "",
  "```mermaid",
  "graph TD",
  "  A[Start] --> B{Choice}",
  "  B -->|yes| C[End]",
  "```",
  "",
  "After the diagram.",
].join("\n");

const BROKEN = ["before the fence", "", "```mermaid", "notadiagram", "  foo", "```", "", "after the fence"].join("\n");

async function readMode(page: Page, title: string) {
  await openNote(page, title);
  await page.getByRole("button", { name: "Read", exact: true }).click();
  await expect(page.locator(".prose-md")).toBeVisible();
}

/** Every script the page has loaded so far, with the bytes it decoded to. A diagram is fetched lazily, so
 *  this is how the suite can see what a note costs that the initial page did not. */
const scripts = (page: Page) =>
  page.evaluate(() =>
    performance
      .getEntriesByType("resource")
      .filter((entry) => /\.js(\?|$)/.test(entry.name))
      .map((entry) => ({ name: entry.name, bytes: (entry as PerformanceResourceTiming).decodedBodySize })),
  );

/** WCAG contrast between the diagram's label text and the page behind it, computed in the browser from
 *  the colours actually painted, not from what a theme file says they should be. */
const labelContrast = (page: Page) =>
  page.evaluate(() => {
    const rgb = (value: string) => (value.match(/[\d.]+/g) ?? []).slice(0, 3).map(Number);
    const luminance = ([r, g, b]: number[]) => {
      const channel = (v: number) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      };
      return 0.2126 * channel(r) + 0.7152 * channel(g) + 0.0722 * channel(b);
    };
    const opaque = (value: string) => rgb(value).length === 3 && !/rgba\(.*,\s*0\)$/.test(value);
    const behind = (from: Element | null) => {
      for (let node = from; node; node = node.parentElement) {
        const colour = getComputedStyle(node).backgroundColor;
        if (opaque(colour)) return colour;
      }
      return getComputedStyle(document.body).backgroundColor;
    };
    // mermaid draws a node's label as HTML inside a foreignObject (a <p>), or as <text> when htmlLabels
    // is off; either way the colour it paints is the one to measure.
    const label = document.querySelector(".mermaid-block .nodeLabel, .mermaid-block .node p, .mermaid-block .node text");
    if (!label) return 0;
    const style = getComputedStyle(label);
    const ink = label instanceof SVGElement ? style.fill : style.color;
    const [light, dark] = [luminance(rgb(ink)), luminance(rgb(behind(label)))].sort((a, b) => b - a);
    return Math.round(((light + 0.05) / (dark + 0.05)) * 100) / 100;
  });

test.describe("renderer: mermaid diagrams", () => {
  test("a ```mermaid fence draws a diagram instead of a code block", async ({ page }) => {
    await openApp(page);
    const title = uniqueTitle("Mermaid");
    await newNote(page, title, DIAGRAM);
    await readMode(page, title);

    const block = page.locator(".prose-md .mermaid-block");
    await expect(block).toHaveAttribute("data-mermaid", "settled");
    await expect(block.locator(".mermaid-diagram svg")).toHaveCount(1);
    // the diagram is mermaid's, not a code block with a language on it: three nodes, with their labels
    await expect(block.locator("svg .node")).toHaveCount(3);
    await expect(block.locator("svg")).toContainText("Start");
    await expect(block.locator("svg")).toContainText("End");
    await expect(block.locator("pre")).toBeHidden();
    await expect(page.locator(".prose-md pre:visible")).toHaveCount(0);
    // and the rest of the note is still there, around it
    await expect(page.locator(".prose-md")).toContainText("After the diagram.");

    const box = await block.boundingBox();
    expect(box?.width ?? 0).toBeGreaterThan(50);
    expect(box?.height ?? 0).toBeGreaterThan(50);
    await page.screenshot({ path: test.info().outputPath("mermaid-dark.png"), fullPage: false });
  });

  test("mermaid is fetched by a note that has a diagram, and not by one that has not", async ({ page }) => {
    await openApp(page);
    const before = await scripts(page);

    const plain = uniqueTitle("No diagram");
    await newNote(page, plain, "# Just words\n\nNothing to draw here.");
    await readMode(page, plain);
    await expect(page.locator(".prose-md")).toContainText("Nothing to draw here.");
    const afterPlain = await scripts(page);
    const addedByPlain = afterPlain.filter((entry) => !before.some((seen) => seen.name === entry.name));
    expect(addedByPlain, "a note with no diagram must not fetch anything new").toEqual([]);

    const drawn = uniqueTitle("With diagram");
    await newNote(page, drawn, DIAGRAM);
    await readMode(page, drawn);
    await expect(page.locator(".prose-md .mermaid-block")).toHaveAttribute("data-mermaid", "settled");

    const addedByDiagram = (await scripts(page)).filter((entry) => !before.some((seen) => seen.name === entry.name));
    expect(addedByDiagram.length, "opening a note with a diagram must fetch the diagram library").toBeGreaterThan(0);
    const bytes = addedByDiagram.reduce((total, entry) => total + entry.bytes, 0);
    console.log(`a diagram costs ${addedByDiagram.length} chunk(s), ${Math.round(bytes / 1024)} KB decoded`);
    expect(bytes, "the mermaid chunk is hundreds of kilobytes, so this cannot be a stray module").toBeGreaterThan(300_000);
  });

  test("the diagram follows the theme and stays legible in both", async ({ page }) => {
    await openApp(page);
    const title = uniqueTitle("Themed diagram");
    await newNote(page, title, DIAGRAM);
    await readMode(page, title);
    await expect(page.locator(".mermaid-block")).toHaveAttribute("data-mermaid", "settled");
    await expect(page.locator(".mermaid-block")).toHaveAttribute("data-mermaid-theme", "dark");

    const darkFill = await page.locator(".mermaid-block .node rect").first().evaluate((el) => getComputedStyle(el).fill);
    expect(darkFill, "the diagram is styled at all: an unstyled node has no fill").not.toBe("rgb(0, 0, 0)");
    const darkContrast = await labelContrast(page);
    console.log(`dark theme label contrast: ${darkContrast}:1`);
    expect(darkContrast).toBeGreaterThanOrEqual(4.5);

    await goToSection(page, "More");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("light"))).toBe(true);
    await goToSection(page, "Notes");
    await readMode(page, title);
    await expect(page.locator(".mermaid-block")).toHaveAttribute("data-mermaid-theme", "light");
    await expect(page.locator(".mermaid-block .mermaid-diagram svg")).toHaveCount(1);

    const lightFill = await page.locator(".mermaid-block .node rect").first().evaluate((el) => getComputedStyle(el).fill);
    expect(lightFill, "the diagram is drawn for the theme in use").not.toBe(darkFill);
    const lightContrast = await labelContrast(page);
    console.log(`light theme label contrast: ${lightContrast}:1`);
    expect(lightContrast).toBeGreaterThanOrEqual(4.5);
    await page.screenshot({ path: test.info().outputPath("mermaid-light.png"), fullPage: false });
  });

  test("a diagram mermaid cannot read falls back to the code block with a reason", async ({ page }) => {
    await openApp(page);
    const title = uniqueTitle("Broken diagram");
    await newNote(page, title, BROKEN);
    await readMode(page, title);

    const block = page.locator(".mermaid-block");
    await expect(block).toHaveAttribute("data-mermaid", "error");
    const error = block.locator(".mermaid-error");
    await expect(error).toBeVisible();
    await expect(error).toContainText("Diagram error");
    // the source is still on screen, to fix
    await expect(block.locator("pre")).toBeVisible();
    await expect(block.locator("pre code")).toContainText("notadiagram");
    // and the note around it is untouched
    await expect(page.locator(".prose-md")).toContainText("before the fence");
    await expect(page.locator(".prose-md")).toContainText("after the fence");
    await page.screenshot({ path: test.info().outputPath("mermaid-error.png"), fullPage: false });
  });
});
