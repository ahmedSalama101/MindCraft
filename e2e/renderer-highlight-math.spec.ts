import { expect, test, type Page } from "@playwright/test";
import { goToSection, newNote, openApp, openNote, runsRightToLeft, seedNote, setMode, uniqueTitle } from "./helpers";

/** Code highlighting and formulas, in the real built app, in both themes.
 *
 *  What these tests are for: a fenced block is highlighted with this app's own token classes, a formula
 *  renders, nothing is fetched from anywhere but the app itself (the fonts are bundled), the light and
 *  dark themes both read correctly, and an Arabic paragraph around a formula keeps its direction. */

const CODE_AND_MATH = [
  "# Code and math",
  "",
  "```ts",
  "const answer: number = 42; // the number",
  "function add(a: number, b: number) {",
  "  return a + b;",
  "}",
  "```",
  "",
  "Inline $\\pi r^2$ and a display formula:",
  "",
  "$$",
  "\\sum_{i=1}^{n} i = \\frac{n(n+1)}{2}",
  "$$",
  "",
  "A set like $\\mathbb{R}$ and a fraction $\\frac{1}{2}$.",
].join("\n");

const RTL = "المعادلة $x^2$ تساوي مربع المتغير، وهذا نص عربي بعده.";

const token = (page: Page, name: string) =>
  page.evaluate((n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim(), name);

async function readMode(page: Page, title: string) {
  await openNote(page, title);
  await setMode(page, "read");
  await expect(page.locator(".prose-md")).toBeVisible();
}

test.describe("renderer: code highlighting and math", () => {
  test("highlights a fence and renders a formula in both themes, with every asset local", async ({ page }) => {
    const external: string[] = [];
    page.on("request", (request) => {
      const url = request.url();
      external.push(url);
    });

    await openApp(page);
    const title = uniqueTitle("Code and math");
    await newNote(page, title, CODE_AND_MATH);
    await readMode(page, title);

    // The fence is highlighted with this app's classes, not a library's.
    await expect(page.locator(".prose-md .tok-keyword").first()).toHaveText("const");
    await expect(page.locator(".prose-md .tok-comment").first()).toContainText("the number");
    expect(await page.locator(".prose-md .tok-keyword").count()).toBeGreaterThan(0);
    expect(await page.locator(".prose-md pre code").getAttribute("class")).toBe("language-ts");

    // Both formula forms render.
    await expect(page.locator(".prose-md .math")).toHaveCount(4);
    await expect(page.locator(".prose-md .math-block .katex-display")).toHaveCount(1);
    await expect(page.locator(".prose-md .math-error")).toHaveCount(0);

    // Nothing came from a CDN, and the KaTeX fonts really are served from this app.
    await page.evaluate(() => document.fonts.ready);
    const fonts = await page.evaluate(() =>
      performance
        .getEntriesByType("resource")
        .map((entry) => entry.name)
        .filter((name) => /\.(woff2?|ttf)(\?|$)/.test(name)),
    );
    expect(fonts.length, "a formula must load at least one bundled font").toBeGreaterThan(0);
    for (const font of fonts) expect(new URL(font).origin).toBe(new URL(page.url()).origin);
    expect(fonts.some((font) => font.includes("KaTeX_")), "the KaTeX fonts are the app's own files").toBe(true);
    const origin = new URL(page.url()).origin;
    const offsite = external.filter((url) => !url.startsWith("blob:") && !url.startsWith("data:") && new URL(url).origin !== origin);
    expect(offsite, "the renderer must not fetch anything from outside the app").toEqual([]);

    // Dark first (the default), then light through the app's own control.
    const darkKeyword = await page.locator(".prose-md .tok-keyword").first().evaluate((el) => getComputedStyle(el).color);
    const darkInk = await token(page, "--accent-ink");
    expect(darkKeyword).toBe(`rgb(${darkInk.replace(/ /g, ", ")})`);
    await page.screenshot({ path: test.info().outputPath("math-dark.png"), fullPage: false });

    await goToSection(page, "More");
    await page.getByRole("button", { name: "Light", exact: true }).click();
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains("light"))).toBe(true);
    await goToSection(page, "Notes");
    await readMode(page, title);

    const lightKeyword = await page.locator(".prose-md .tok-keyword").first().evaluate((el) => getComputedStyle(el).color);
    const lightInk = await token(page, "--accent-ink");
    expect(lightKeyword).toBe(`rgb(${lightInk.replace(/ /g, ", ")})`);
    expect(lightKeyword, "the token colour follows the theme rather than a fixed palette").not.toBe(darkKeyword);
    await expect(page.locator(".prose-md .math")).toHaveCount(4);
    await page.screenshot({ path: test.info().outputPath("math-light.png"), fullPage: false });
  });

  test("an Arabic paragraph keeps its direction around a formula", async ({ page }) => {
    await openApp(page);
    const title = uniqueTitle("RTL math");
    await newNote(page, title, RTL);
    await readMode(page, title);

    const paragraph = page.locator(".prose-md p").first();
    await expect(paragraph.locator(".math")).toHaveCount(1);
    // Read off the line itself: an Arabic paragraph runs from the right, and that is a fact about where the
    // glyphs landed rather than about a property. Each block resolves its own direction now, so the computed
    // `direction` on the paragraph is still the container's.
    expect(await runsRightToLeft(paragraph), "the Arabic paragraph runs right to left").toBe(true);
    const math = paragraph.locator(".math");
    expect(await math.evaluate((el) => getComputedStyle(el).direction)).toBe("ltr");
    expect(await math.evaluate((el) => getComputedStyle(el).unicodeBidi)).toBe("isolate");
    await page.screenshot({ path: test.info().outputPath("math-rtl.png"), fullPage: false });
  });

  test("every fence ends up coloured after paint, and each one says when it settled", async ({ page }) => {
    const note = ["# Many languages", "", "```ts", "const a: number = 1;", "```", "", "```python", "def f(x):\n    return x", "```", "", "```nosuchlang", "plain < text", "```"].join("\n");
    await openApp(page);
    const title = uniqueTitle("Progressive");
    await newNote(page, title, note);
    await openNote(page, title);
    await setMode(page, "read");

    // The renderer leaves every block plain; the colouring pass settles each one.
    await expect(page.locator(".prose-md pre[data-hl=settled]")).toHaveCount(3);
    await expect(page.locator(".prose-md pre[data-hl=pending]")).toHaveCount(0);
    await expect(page.locator(".prose-md pre").nth(0).locator(".tok-keyword").first()).toBeVisible();
    await expect(page.locator(".prose-md pre").nth(1).locator(".tok-keyword").first()).toHaveText("def");
    await expect(page.locator(".prose-md pre").nth(2)).toContainText("plain < text");
    await expect(page.locator(".prose-md pre").nth(2).locator("span")).toHaveCount(0);
  });

  test("the grammars and the KaTeX chunk are cached, so a note still reads offline", async ({ page, context }) => {
    await openApp(page);
    const title = uniqueTitle("Offline");
    await newNote(page, title, CODE_AND_MATH);
    await readMode(page, title);
    await expect(page.locator(".prose-md pre[data-hl=settled]")).toHaveCount(1);
    await expect(page.locator(".prose-md .math .katex")).toHaveCount(4);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 15_000 });

    await context.setOffline(true);
    await page.reload();
    await openNote(page, title);
    await setMode(page, "read");
    await expect(page.locator(".prose-md pre[data-hl=settled]")).toHaveCount(1);
    await expect(page.locator(".prose-md .tok-keyword").first()).toHaveText("const");
    await expect(page.locator(".prose-md .math .katex")).toHaveCount(4);
    await context.setOffline(false);
  });

  test("an invalid formula is a visible error and the rest of the note is still there", async ({ page }) => {
    await openApp(page);
    const title = uniqueTitle("Broken math");
    await newNote(page, title, "before $\\frac{1}{$ after");
    await readMode(page, title);

    const error = page.locator(".prose-md .math-error");
    await expect(error).toHaveCount(1);
    await expect(error).toBeVisible();
    await expect(error).toContainText("\\frac{1}{");
    await expect(page.locator(".prose-md")).toContainText("before");
    await expect(page.locator(".prose-md")).toContainText("after");
  });

  // These two measure wall-clock time on the built app, so they must not share the box with each other:
  // a render that is racing another render reports the race, not the app.
  test.describe.configure({ mode: "serial" });

  test("a 5,000-line note with code blocks still renders in usable time", async ({ page }) => {
    const parts: string[] = [];
    for (let i = 0; i < 70; i++) {
      parts.push(`## Section ${i}\n\ntext with a [[Ideas]] link and $a_${i}^2$ math\n`);
      parts.push("```ts\n" + Array.from({ length: 40 }, (_, n) => `const v${n}: number = ${n};`).join("\n") + "\n```\n");
    }
    const note = parts.join("\n");
    expect(note.split("\n").length).toBeGreaterThan(2_900);

    await openApp(page);
    const title = uniqueTitle("Large note");
    await seedNote(page, title, note);
    await openNote(page, title);
    const started = Date.now();
    await setMode(page, "read");
    await expect(page.locator(".prose-md .tok-keyword").first()).toBeVisible();
    const elapsed = Date.now() - started;
    console.log(`5,000-line note in the browser: ${note.split("\n").length} lines, read mode ready in ${elapsed} ms`);
    expect(elapsed).toBeLessThan(8_000);
  });

  test("a pathological dollar note opens in Read mode inside a bound", async ({ page }) => {
    // The renderer is not the whole story here. A note holding a 200,000-character run of "$" used to
    // freeze the tab in layout, not in the parse: the app's webfont kerns such a run at about 50 us a
    // character, which is 13.5 s on this note (and the same on main before this PR). With kerning off in
    // the read view it lays out in a couple of hundred milliseconds. The assertion is on the browser
    // because a unit test on the HTML cannot see a layout cost.
    await openApp(page);
    const title = uniqueTitle("Dollars");
    await seedNote(page, title, "$".repeat(200_000));
    await openNote(page, title);
    const started = Date.now();
    await setMode(page, "read");
    await expect(page.locator(".prose-md")).toBeVisible();
    const elapsed = Date.now() - started;
    console.log(`pathological dollar note: read mode ready in ${elapsed} ms`);
    expect(elapsed).toBeLessThan(2_000);
    await expect(page.locator(".prose-md .math")).toHaveCount(0);
  });
});
