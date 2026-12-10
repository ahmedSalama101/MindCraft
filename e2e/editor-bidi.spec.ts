import { expect, test } from "@playwright/test";
import { bodyText, openApp, openNote, seedNote } from "./helpers";

/**
 * A note that mixes Arabic and English, line by line, which is how the notes this app is used for actually look.
 *
 * The bug this pins: CSS draws each line the right way round on its own (`unicode-bidi: plaintext`), but the
 * editor had no direction per line, so its idea of where the caret could go disagreed with the drawing, and
 * ArrowLeft jumped between the Arabic run and the English word inside a line instead of stepping through it.
 */
const NOTE = [
  "ملاحظات المشروع",
  "This line is English and reads left to right.",
  "هذا سطر عربي فيه كلمة English في الوسط.",
  "2024 was the year of the rewrite.",
  "- عنصر في قائمة عربية",
  "> اقتباس بالعربية مع كلمة quoted.",
].join("\n");

const ARABIC_LINE = 2;

async function openMixedNote(page: import("@playwright/test").Page) {
  await openApp(page);
  await seedNote(page, "Bidi note", NOTE);
  await openNote(page, "Bidi note");
  await page.locator(".cm-line").first().waitFor();
}

test("each line carries its own direction, and the editor is told to read it", async ({ page }) => {
  await openMixedNote(page);
  const lines = await page.evaluate(() =>
    Array.from(document.querySelectorAll(".cm-line")).map((el) => ({
      text: (el.textContent ?? "").trim(),
      dir: el.getAttribute("dir"),
      computed: getComputedStyle(el).direction,
    })),
  );
  // A line of Arabic, a line of English, a line of Arabic with English words inside it, a line that starts with
  // a number, a bullet holding Arabic and a quote holding Arabic.
  expect(lines.map((line) => line.dir)).toEqual(["rtl", "ltr", "rtl", "ltr", "rtl", "rtl"]);
  // The attribute is not decoration: it is what CodeMirror reads back for the line.
  for (const line of lines) expect(line.computed, line.text).toBe(line.dir);
});

test("End and Home stay on the line the caret is on, and typing at either end lands at that end", async ({ page }) => {
  await openMixedNote(page);
  const line = page.locator(".cm-line").nth(ARABIC_LINE);
  await line.click();
  await page.keyboard.press("End");
  await page.keyboard.insertText("X");
  await expect.poll(async () => (await bodyText(page)).split("\n")[ARABIC_LINE]).toMatch(/الوسط\.X$/);
  await page.keyboard.press("Home");
  await page.keyboard.insertText("Y");
  await expect.poll(async () => (await bodyText(page)).split("\n")[ARABIC_LINE]).toMatch(/^Yهذا سطر عربي/);
});

/** The caret's position as "line index : offset inside that line", read from CodeMirror's selection state.
 *
 *  Decorations split a line into several text nodes, so a node-local offset is not comparable from one press
 *  to the next; this counts the line's text as one string, which is what the note holds.
 */
async function caretAt(page: import("@playwright/test").Page): Promise<string> {
  return page.evaluate(() => {
    const selection = window.getSelection();
    if (!selection || selection.rangeCount === 0) return "none";
    const range = selection.getRangeAt(0);
    const start = range.startContainer;
    const element = start.nodeType === Node.TEXT_NODE ? start.parentElement : (start as HTMLElement);
    const line = element?.closest(".cm-line");
    if (!line) return "none";
    const lines = Array.from(document.querySelectorAll(".cm-line"));
    const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    let offset = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node === start) return `${lines.indexOf(line)}:${offset + range.startOffset}`;
      offset += (node.textContent ?? "").length;
    }
    return "none";
  });
}

test("ArrowLeft on an Arabic line steps through that line, one position at a time", async ({ page }) => {
  await openMixedNote(page);
  const line = page.locator(".cm-line").nth(ARABIC_LINE);
  await line.click();
  await page.keyboard.press("Home");
  expect(await caretAt(page), "Home puts the caret at the line's start").toBe(`${ARABIC_LINE}:0`);
  const walk: string[] = [];
  for (let i = 0; i < 10; i += 1) {
    await page.keyboard.press("ArrowLeft");
    walk.push(await caretAt(page));
  }
  // Right to left, the caret walks forward through the line and stays on it. Before each line had a direction
  // of its own the first press left the line altogether and the rest wandered through the line above it.
  expect(walk, "ten presses walk the line and stay on it").toEqual(
    Array.from({ length: 10 }, (_, i) => `${ARABIC_LINE}:${i + 1}`),
  );
});
