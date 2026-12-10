import { chromium } from '@playwright/test';

const BASE = process.argv[2] || 'http://127.0.0.1:4321';
const LABEL = process.argv[3] || 'current-csp';
const SHOTS = '/downloads/proto-codemirror';
const result = { label: LABEL, base: BASE, roundtrip: null, desktop: {}, mobile: {}, textarea: null, console: [] };

const browser = await chromium.launch({ channel: 'chrome' });

const EXTRA = [
  { title: 'ملاحظة عربية', content: '# ملاحظة عربية\n\nده **نص عريض** وده *مائل*، وفيه [[فكرة]] كمان.\n\n- عنصر أول\n- عنصر تاني\n' },
  { title: 'Mixing directions', content: '# Mixing\n\nArabic في نص English في نفس السطر، وده **bold** كمان.\n' },
  { title: 'Table', content: '| a | b |\n| - | - |\n| 1 | 2 |\n' },
  { title: 'Fence', content: '```js\nconst a = **b**;\n```\n' },
  { title: 'Wikilinks', content: 'See [[Ideas]] and [[Ideas|an idea]].\n' },
  { title: 'No trailing newline', content: '# No newline\n\nLast line without one' },
  { title: 'CRLF', content: '# CRLF\r\n\r\nLine two\r\n' },
  { title: 'Unicode', content: '# ok 👍\n\nاَلْعَرَبِيَّةُ\n' },
  { title: 'Long line', content: '# Long\n\n' + 'word '.repeat(300) },
  { title: 'Blank lines', content: '\n\n\n' },
  { title: 'Tasks and nesting', content: '- [x] done\n- [ ] todo\n  - nested\n' },
];

const readStored = () => {
  return new Promise((res, rej) => {
    const open = indexedDB.open('mindcraft');
    open.onsuccess = () => {
      const db = open.result;
      const tx = db.transaction('docs', 'readonly');
      const store = tx.objectStore('docs');
      const spacesReq = store.get('spaces');
      spacesReq.onsuccess = () => {
        const id = spacesReq.result.value.spaces[0].id;
        const tx2 = db.transaction('docs', 'readonly');
        const wsReq = tx2.objectStore('docs').get('workspace:' + id);
        wsReq.onsuccess = () => res(wsReq.result.value.notes);
        wsReq.onerror = () => rej(wsReq.error);
      };
      spacesReq.onerror = () => rej(spacesReq.error);
    };
    open.onerror = () => rej(open.error);
  });
};

const firstDiff = (a, b) => {
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i += 1;
  let tail = 0;
  while (tail < a.length - i && tail < b.length - i && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
  return { at: i, removed: a.slice(i, a.length - tail), inserted: b.slice(i, b.length - tail) };
};
const lineOf = (text, offset) => text.slice(0, offset).split('\n').length - 1;

const seed = async (target, extra) => {
  await target.evaluate(async (extraNotes) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('mindcraft'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const get = (key) => new Promise((res, rej) => { const tx = db.transaction('docs', 'readonly'); const rq = tx.objectStore('docs').get(key); rq.onsuccess = () => res(rq.result ? rq.result.value : null); rq.onerror = () => rej(rq.error); });
    const put = (key, value) => new Promise((res, rej) => { const tx = db.transaction('docs', 'readwrite'); tx.objectStore('docs').put({ key, value }); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
    const spaces = await get('spaces');
    const id = spaces.spaces[0].id;
    const ws = await get('workspace:' + id);
    const now = Date.now();
    const made = extraNotes.map((note, i) => ({ id: 'protonote' + i, title: note.title, folder: '', content: note.content, created: now + i, updated: now + i }));
    const keep = ws.notes.filter((note) => !made.some((m) => m.id === note.id));
    await put('workspace:' + id, { notes: [...keep, ...made], folders: ws.folders, rev: (ws.rev || 0) + 1 });
  }, extra);
};

const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('console', (m) => { if (m.type() === 'error') result.console.push(m.text().slice(0, 300)); });
page.on('pageerror', (e) => result.console.push('pageerror: ' + e.message));

await page.goto(BASE + '/', { waitUntil: 'load' });
await page.waitForTimeout(2500);

result.textarea = await page.evaluate(() => {
  const ta = document.createElement('textarea');
  ta.value = '# a\r\nb\r\n';
  return ta.value;
});

await seed(page, EXTRA);

const notes = await page.evaluate(readStored);
const list = notes.map((n) => ({ id: n.id, title: n.title, content: n.content }));

const roundtrip = [];
for (const note of list) {
  await page.goto(BASE + '/proto/codemirror/?note=' + note.id, { waitUntil: 'load' });
  await page.waitForSelector('.cm-content');
  const opened = await page.evaluate(() => document.querySelector('.proto-title')?.textContent ?? '');
  await page.getByRole('button', { name: 'Save now' }).click();
  await page.waitForFunction(() => document.querySelector('.proto-bar .proto-status')?.textContent === 'Saved', null, { timeout: 8000 });
  const after = await page.evaluate(readStored);
  const stored = after.find((n) => n.id === note.id);
  const identical = stored && stored.content === note.content;
  roundtrip.push({ title: note.title, bytes: note.content.length, openedTitle: opened, openedRight: opened === note.title, identical: Boolean(identical), ...(identical ? {} : { diff: firstDiff(note.content, stored ? stored.content : '') }) });
}
result.roundtrip = { notes: roundtrip.length, identical: roundtrip.filter((r) => r.identical).length, rows: roundtrip };

const arabic = list.find((n) => n.title === 'ملاحظة عربية');
const mixed = list.find((n) => n.title === 'Mixing directions');
const welcome = list.find((n) => n.title === 'Welcome to MindCraft');

await page.goto(BASE + '/proto/codemirror/?note=' + welcome.id, { waitUntil: 'load' });
await page.waitForSelector('.cm-content');
await page.waitForTimeout(400);
result.styles = await page.evaluate(() => {
  const content = document.querySelector('.cm-content');
  const line = document.querySelector('.cm-line');
  return {
    whiteSpace: content ? getComputedStyle(content).whiteSpace : null,
    lineHeight: line ? getComputedStyle(line).lineHeight : null,
    fontFamily: content ? getComputedStyle(content).fontFamily.slice(0, 60) : null,
    styleTags: document.querySelectorAll('style').length,
    editorHeight: document.querySelector('.cm-editor')?.getBoundingClientRect().height ?? null,
  };
});

result.desktop.lines = await page.evaluate(() => {
  const lines = [...document.querySelectorAll('.cm-line')];
  return lines.slice(0, 12).map((el, i) => ({ i, shown: el.textContent.slice(0, 60), classes: el.className }));
});

const target = page.locator('.cm-line').nth(6);
const box = await target.boundingBox();
const before = (await page.evaluate(readStored)).find((n) => n.id === welcome.id).content;
await page.mouse.click(box.x + 60, box.y + box.height / 2);
await page.waitForTimeout(150);
result.desktop.caretAfterClick = await page.evaluate(() => {
  const sel = window.getSelection();
  const node = sel.anchorNode;
  if (!node) return null;
  const el = node.nodeType === 3 ? node.parentElement : node;
  const line = el.closest('.cm-line');
  const lines = [...document.querySelectorAll('.cm-line')];
  return { line: lines.indexOf(line), offset: sel.anchorOffset };
});
await page.keyboard.type('Z');
await page.waitForTimeout(900);
const afterTyping = (await page.evaluate(readStored)).find((n) => n.id === welcome.id).content;
const typingDiff = firstDiff(before, afterTyping);
result.desktop.typing = { ...typingDiff, landedOnLine: lineOf(afterTyping, typingDiff.at), expectedLine: 6, caretLine: result.desktop.caretAfterClick ? result.desktop.caretAfterClick.line : null };

await page.keyboard.press('Control+Home');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('ArrowDown');
await page.keyboard.press('End');
await page.keyboard.type('Q');
await page.waitForTimeout(900);
const afterArrows = (await page.evaluate(readStored)).find((n) => n.id === welcome.id).content;
const arrowDiff = firstDiff(afterTyping, afterArrows);
result.desktop.arrowKeys = { ...arrowDiff, landedOnLine: lineOf(afterArrows, arrowDiff.at) };

result.desktop.heading = await page.evaluate(() => ({ line0: document.querySelector('.cm-line').textContent.slice(0, 40) }));
await page.locator('.cm-line').first().click();
await page.waitForTimeout(200);
result.desktop.headingWithCaret = await page.evaluate(() => document.querySelector('.cm-line').textContent.slice(0, 40));

await page.goto(BASE + '/proto/codemirror/?note=' + arabic.id, { waitUntil: 'load' });
await page.waitForSelector('.cm-content');
await page.waitForTimeout(400);
result.desktop.arabic = await page.evaluate(() => {
  const lines = [...document.querySelectorAll('.cm-line')];
  return {
    dirs: lines.slice(0, 6).map((el) => ({ text: el.textContent.slice(0, 40), direction: getComputedStyle(el).direction, unicodeBidi: getComputedStyle(el).unicodeBidi })),
    editorDir: document.querySelector('.cm-content')?.getAttribute('dir'),
  };
});
const arabicBefore = (await page.evaluate(readStored)).find((n) => n.id === arabic.id).content;
const arabicLines = await page.locator('.cm-line').count();
const lastLine = page.locator('.cm-line').nth(arabicLines - 1);
const lastBox = await lastLine.boundingBox();
await page.mouse.click(lastBox.x + lastBox.width - 10, lastBox.y + lastBox.height / 2);
await page.keyboard.press('End');
await page.keyboard.type(' جديد');
await page.keyboard.press('Enter');
await page.keyboard.type('سطر تاني');
await page.waitForTimeout(900);
const arabicAfter = (await page.evaluate(readStored)).find((n) => n.id === arabic.id).content;
result.desktop.arabicTyping = { before: arabicBefore.slice(-40), after: arabicAfter.slice(-60), grew: arabicAfter.length - arabicBefore.length };

await page.goto(BASE + '/proto/codemirror/?note=' + mixed.id, { waitUntil: 'load' });
await page.waitForSelector('.cm-content');
result.desktop.mixed = await page.evaluate(() => {
  const lines = [...document.querySelectorAll('.cm-line')];
  return lines.slice(0, 4).map((el) => ({ text: el.textContent.slice(0, 50), direction: getComputedStyle(el).direction }));
});

await page.goto(BASE + '/proto/codemirror/?note=' + welcome.id, { waitUntil: 'load' });
await page.waitForSelector('.cm-content');
await page.locator('.cm-line').nth(3).click();
await page.waitForTimeout(400);
await page.screenshot({ path: SHOTS + '/' + LABEL + '-desktop-1280.png', fullPage: false });

await page.goto(BASE + '/proto/codemirror/?note=' + arabic.id, { waitUntil: 'load' });
await page.waitForSelector('.cm-content');
await page.waitForTimeout(400);
await page.screenshot({ path: SHOTS + '/' + LABEL + '-arabic-1280.png', fullPage: false });
await ctx.close();

const mctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 });
const mpage = await mctx.newPage();
mpage.on('console', (m) => { if (m.type() === 'error') result.console.push('mobile: ' + m.text().slice(0, 200)); });
await mpage.goto(BASE + '/', { waitUntil: 'load' });
await mpage.waitForTimeout(2500);
await seed(mpage, EXTRA);
const mNotes = await mpage.evaluate(readStored);
const mWelcome = mNotes.find((n) => n.title === 'Welcome to MindCraft');
await mpage.goto(BASE + '/proto/codemirror/?note=' + mWelcome.id, { waitUntil: 'load' });
await mpage.waitForSelector('.cm-content');
await mpage.waitForTimeout(500);

const mBefore = (await mpage.evaluate(readStored)).find((n) => n.id === mWelcome.id).content;
const mLine = mpage.locator('.cm-line').nth(6);
const mBox = await mLine.boundingBox();
await mpage.touchscreen.tap(mBox.x + 40, mBox.y + mBox.height / 2);
await mpage.waitForTimeout(200);
result.mobile.caretAfterTap = await mpage.evaluate(() => {
  const sel = window.getSelection();
  const node = sel.anchorNode;
  if (!node) return null;
  const el = node.nodeType === 3 ? node.parentElement : node;
  const line = el.closest('.cm-line');
  const lines = [...document.querySelectorAll('.cm-line')];
  return { line: lines.indexOf(line), offset: sel.anchorOffset };
});
await mpage.keyboard.type('M');
await mpage.waitForTimeout(900);
const mAfterTap = (await mpage.evaluate(readStored)).find((n) => n.id === mWelcome.id).content;
const mDiff = firstDiff(mBefore, mAfterTap);
result.mobile.typing = { ...mDiff, landedOnLine: lineOf(mAfterTap, mDiff.at), expectedLine: 6 };

const midLine = mpage.locator('.cm-line').nth(8);
const midBox = await midLine.boundingBox();
await mpage.touchscreen.tap(midBox.x + 30, midBox.y + midBox.height / 2);
await mpage.waitForTimeout(200);
await mpage.keyboard.press('Enter');
await mpage.waitForTimeout(900);
const mAfterEnter = (await mpage.evaluate(readStored)).find((n) => n.id === mWelcome.id).content;
const enterDiff = firstDiff(mAfterTap, mAfterEnter);
result.mobile.enterMid = { ...enterDiff, landedOnLine: lineOf(mAfterEnter, enterDiff.at) };

await mpage.keyboard.press('Control+End');
await mpage.keyboard.type('tail');
await mpage.keyboard.press('Enter');
await mpage.keyboard.type('new last line');
await mpage.waitForTimeout(900);
const mAfterEnd = (await mpage.evaluate(readStored)).find((n) => n.id === mWelcome.id).content;
result.mobile.enterAtEnd = { tail: mAfterEnd.slice(-40) };

await mpage.keyboard.down('Shift');
for (let i = 0; i < 5; i += 1) await mpage.keyboard.press('ArrowLeft');
await mpage.keyboard.up('Shift');
result.mobile.selection = await mpage.evaluate(() => String(window.getSelection()?.toString() ?? ''));
await mpage.keyboard.press('Backspace');
await mpage.waitForTimeout(900);
const mAfterDelete = (await mpage.evaluate(readStored)).find((n) => n.id === mWelcome.id).content;
result.mobile.selectAndDelete = { removed: mAfterEnd.length - mAfterDelete.length, tail: mAfterDelete.slice(-40) };

await mpage.screenshot({ path: SHOTS + '/' + LABEL + '-phone-390.png', fullPage: false });
await mctx.close();
await browser.close();
console.log(JSON.stringify(result, null, 2));
