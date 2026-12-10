import { expect, test } from "@playwright/test";
import { bodyText, openApp, openNote, seedNote } from "./helpers";

const NOTE = [
  "ملاحظات المشروع",
  "This line is English and reads left to right.",
  "هذا سطر عربي فيه كلمة English في الوسط.",
  "2024 was the year of the rewrite.",
  "- عنصر في قائمة عربية",
  "> اقتباس بالعربية مع كلمة quoted.",
].join("\n");

test("bidi probe", async ({ page }) => {
  await page.setViewportSize({ width: 1100, height: 820 });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await openApp(page);
  await seedNote(page, "Bidi probe", NOTE);
  await openNote(page, "Bidi probe");
  await page.locator(".cm-line").first().waitFor();

  const lines = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".cm-line")).map((el) => ({
      text: (el.textContent ?? "").slice(0, 34),
      dirAttr: el.getAttribute("dir"),
      computed: getComputedStyle(el).direction,
      bidi: getComputedStyle(el).unicodeBidi,
    })),
  );
  console.log("LINES " + JSON.stringify(lines, null, 1));

  // End, then a character: where does it land on an Arabic line?
  await page.locator(".cm-line").nth(2).click();
  await page.keyboard.press("End");
  await page.keyboard.insertText("X");
  console.log("END+ X " + JSON.stringify(await bodyText(page)));

  // Home, then a character.
  await page.locator(".cm-line").nth(2).click();
  await page.keyboard.press("Home");
  await page.keyboard.insertText("Y");
  console.log("HOME+ Y " + JSON.stringify(await bodyText(page)));

  // Arrow across the boundary of the mixed line: count the presses it takes to reach the start from the end.
  await page.locator(".cm-line").nth(2).click();
  await page.keyboard.press("End");
  const seen: string[] = [];
  for (let i = 0; i < 30; i += 1) {
    await page.keyboard.press("ArrowLeft");
    const sel = await page.evaluate(() => {
      const s = window.getSelection();
      const node = s?.anchorNode;
      if (!node || !s) return null;
      const el = node.nodeType === 3 ? node.parentElement : (node as HTMLElement);
      const line = el?.closest(".cm-line");
      if (!line) return null;
      return { line: (line.textContent ?? "").slice(0, 12), offset: s.anchorOffset };
    });
    seen.push(JSON.stringify(sel));
  }
  console.log("ARROWS " + JSON.stringify(seen));

  await page.locator(".cm-line").nth(2).click();
  await page.keyboard.press("End");
  await page.screenshot({ path: "/downloads/bidi-before-editor.png" });
  await expect(page.locator(".cm-line").first()).toBeVisible();
});
