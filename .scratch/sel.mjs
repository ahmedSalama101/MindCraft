import { chromium } from '@playwright/test';
const BASE = process.argv[2];
const out = {};
const browser = await chromium.launch({ channel: 'chrome' });

const readStored = () => new Promise((res, rej) => {
  const open = indexedDB.open('mindcraft');
  open.onsuccess = () => {
    const db = open.result;
    const rq = db.transaction('docs','readonly').objectStore('docs').get('spaces');
    rq.onsuccess = () => {
      const id = rq.result.value.spaces[0].id;
      const r2 = db.transaction('docs','readonly').objectStore('docs').get('workspace:' + id);
      r2.onsuccess = () => res(r2.result.value.notes);
      r2.onerror = () => rej(r2.error);
    };
  };
});

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
await page.goto(BASE + '/', { waitUntil: 'load' });
await page.waitForTimeout(2500);
const notes = await page.evaluate(readStored);
const welcome = notes.find((n) => n.title === 'Welcome to MindCraft');
await page.goto(BASE + '/proto/codemirror/?note=' + welcome.id, { waitUntil: 'load' });
await page.waitForSelector('.cm-content');
const line = page.locator('.cm-line').nth(6);
const box = await line.boundingBox();
await page.mouse.click(box.x + 120, box.y + box.height / 2);
await page.keyboard.press('End');
const before = (await page.evaluate(readStored)).find((n) => n.id === welcome.id).content;
await page.keyboard.down('Shift');
for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowLeft');
await page.keyboard.up('Shift');
out.desktopSelection = await page.evaluate(() => String(window.getSelection()?.toString() ?? ''));
await page.keyboard.press('Backspace');
await page.waitForTimeout(900);
const after = (await page.evaluate(readStored)).find((n) => n.id === welcome.id).content;
out.desktopRemoved = before.length - after.length;
out.desktopLine = { before: before.split('\n')[6], after: after.split('\n')[6] };
await ctx.close();

const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
const mpage = await mctx.newPage();
await mpage.goto(BASE + '/', { waitUntil: 'load' });
await mpage.waitForTimeout(2500);
const mnotes = await mpage.evaluate(readStored);
const mw = mnotes.find((n) => n.title === 'Welcome to MindCraft');
await mpage.goto(BASE + '/proto/codemirror/?note=' + mw.id, { waitUntil: 'load' });
await mpage.waitForSelector('.cm-content');
const mline = mpage.locator('.cm-line').nth(6);
const mbox = await mline.boundingBox();
await mpage.touchscreen.tap(mbox.x + 60, mbox.y + mbox.height / 2);
await mpage.waitForTimeout(120);
await mpage.touchscreen.tap(mbox.x + 60, mbox.y + mbox.height / 2);
await mpage.waitForTimeout(300);
out.mobileDoubleTapSelection = await mpage.evaluate(() => String(window.getSelection()?.toString() ?? ''));
out.mobileCaret = await mpage.evaluate(() => {
  const sel = window.getSelection();
  const node = sel.anchorNode;
  if (!node) return null;
  const el = node.nodeType === 3 ? node.parentElement : node;
  const lines = [...document.querySelectorAll('.cm-line')];
  return { line: lines.indexOf(el.closest('.cm-line')), offset: sel.anchorOffset, rangeCount: sel.rangeCount };
});
const mBefore = (await mpage.evaluate(readStored)).find((n) => n.id === mw.id).content;
await mpage.keyboard.press('Backspace');
await mpage.waitForTimeout(900);
const mAfter = (await mpage.evaluate(readStored)).find((n) => n.id === mw.id).content;
out.mobileRemovedByBackspace = mBefore.length - mAfter.length;
out.mobileLine = { before: mBefore.split('\n')[6], after: mAfter.split('\n')[6] };
await mctx.close();
await browser.close();
console.log(JSON.stringify(out, null, 2));
