/**
 * A tap puts the caret where the person tapped.
 *
 * The rendered block is not the source: the renderer consumes markers (`#` on a heading, `**` around bold, a
 * list's `- `) and draws a line break as nothing at all. Before this test the caret was found by searching the
 * rendered text before the click in the source, so a tap after any consumed marker put the caret in the wrong
 * place: in the middle of `**bold**`, or back at the start of the block.
 */
import { expect, test } from "@playwright/test";
import { newNote, openApp, setMode } from "./helpers";

async function clickWord(page: any, word: string) {
  const box = await page.evaluate((w: string) => {
    const el = (Array.from(document.querySelectorAll("[data-unit]")) as HTMLElement[]).filter((e) => e.tagName !== "TEXTAREA" && (e.textContent ?? "").includes(w)).pop() as HTMLElement;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    let n: Node | null;
    while ((n = walker.nextNode())) {
      const i = (n.textContent ?? "").indexOf(w);
      if (i >= 0) {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        const b = r.getBoundingClientRect();
        return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
      }
    }
    return null;
  }, word);
  if (!box) throw new Error(`no rendered ${word}`);
  await page.mouse.click(box.x, box.y);
  await page.waitForTimeout(250);
  return page.evaluate(() => {
    const t = document.querySelector('textarea[aria-label="Current block"]') as HTMLTextAreaElement | null;
    return t ? t.selectionStart : null;
  });
}

const cases: [string, string, string, number][] = [
  ["bold", "some **bold** words", "words", 14],
  ["soft break", "one\ntwo", "two", 4],
  ["heading", "# Heading words here", "words", 10],
  ["list item", "- item one here", "here", 11],
];

for (const [name, content, word, want] of cases) {
  test(`tap lands on the character tapped: ${name}`, async ({ page }) => {
    await openApp(page);
    const title = `C3 ${name}`;
    await newNote(page, title, "first para\n\n" + content + "\n");
    await setMode(page, "live");
    const at = await clickWord(page, word);
    expect(at, `${name}: caret after tapping "${word}"`).toBe(want);
  });
}
