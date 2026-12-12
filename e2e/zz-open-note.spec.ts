import { test } from "@playwright/test";
import { openApp, waitForWorkspace } from "./helpers";

test.use({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });

test("opening a note: the bar, the text, the writing surface", async ({ page }) => {
  const cdp = await page.context().newCDPSession(page);
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the seeded notes");
  await cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 });
  await page.waitForTimeout(500);

  const result = await page.evaluate(async () => {
    const t0 = performance.now();
    const marks: Record<string, number> = {};
    const bar = () => Array.from(document.querySelectorAll("button")).some((b) => (b.textContent ?? "").trim() === "Read");
    const text = () => !!document.querySelector('[data-testid="note-preview"]');
    const surface = () => !!document.querySelector(".cm-editor, [contenteditable='true']");
    let longest = 0;
    let last = performance.now();
    const watch = () => {
      const now = performance.now();
      longest = Math.max(longest, now - last);
      last = now;
      if (!marks.bar && bar()) marks.bar = now - t0;
      if (!marks.text && text()) marks.text = now - t0;
      if (!marks.surface && surface()) marks.surface = now - t0;
      if (!marks.surface) requestAnimationFrame(watch);
    };
    requestAnimationFrame(watch);
    const row = Array.from(document.querySelectorAll("button")).find((b) => (b.querySelector("span")?.textContent ?? "").includes("Welcome to MindCraft"));
    (row as HTMLButtonElement).click();
    await new Promise((r) => setTimeout(r, 4000));
    return { marks, longest: Math.round(longest) };
  });
  console.log("NOTE OPEN " + JSON.stringify(result));
});
