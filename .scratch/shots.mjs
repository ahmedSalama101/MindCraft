import { chromium } from '@playwright/test';
const BASE = process.argv[2];
const LABEL = process.argv[3];
const SHOTS = '/downloads/proto-codemirror';
const EXTRA = [
  { title: 'ملاحظة عربية', content: '# ملاحظة عربية\n\nده **نص عريض** وده *مائل*، وفيه [[فكرة]] كمان.\n\n- عنصر أول\n- عنصر تاني\n\n> اقتباس عربي\n\n```js\nconst x = 1;\n```\n' },
];
const browser = await chromium.launch({ channel: 'chrome' });
const seed = async (target, extra) => {
  await target.evaluate(async (extraNotes) => {
    const db = await new Promise((res, rej) => { const r = indexedDB.open('mindcraft'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
    const get = (key) => new Promise((res, rej) => { const tx = db.transaction('docs', 'readonly'); const rq = tx.objectStore('docs').get(key); rq.onsuccess = () => res(rq.result ? rq.result.value : null); rq.onerror = () => rej(rq.error); });
    const put = (key, value) => new Promise((res, rej) => { const tx = db.transaction('docs', 'readwrite'); tx.objectStore('docs').put({ key, value }); tx.oncomplete = () => res(true); tx.onerror = () => rej(tx.error); });
    const spaces = await get('spaces');
    const id = spaces.spaces[0].id;
    const ws = await get('workspace:' + id);
    const now = Date.now();
    const made = extraNotes.map((note, i) => ({ id: 'shotnote' + i, title: note.title, folder: '', content: note.content, created: now + i, updated: now + i }));
    const keep = ws.notes.filter((note) => !made.some((m) => m.id === note.id));
    await put('workspace:' + id, { notes: [...keep, ...made], folders: ws.folders, rev: (ws.rev || 0) + 1 });
  }, extra);
};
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
for (const [name, opts] of [['desktop-1280', { viewport: { width: 1280, height: 900 } }], ['phone-390', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }]]) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  await seed(page, EXTRA);
  const notes = await page.evaluate(readStored);
  const welcome = notes.find((n) => n.title === 'Welcome to MindCraft');
  const arabic = notes.find((n) => n.title === 'ملاحظة عربية');
  await page.goto(BASE + '/proto/codemirror/?note=' + welcome.id, { waitUntil: 'load' });
  await page.waitForSelector('.cm-content');
  await page.waitForTimeout(500);
  const line = page.locator('.cm-line').nth(6);
  const box = await line.boundingBox();
  if (opts.isMobile) await page.touchscreen.tap(box.x + 40, box.y + box.height / 2);
  else await page.mouse.click(box.x + 40, box.y + box.height / 2);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${LABEL}-${name}-note.png` });
  await page.goto(BASE + '/proto/codemirror/?note=' + arabic.id, { waitUntil: 'load' });
  await page.waitForSelector('.cm-content');
  await page.waitForTimeout(500);
  const aline = page.locator('.cm-line').nth(2);
  const abox = await aline.boundingBox();
  if (opts.isMobile) await page.touchscreen.tap(abox.x + abox.width - 20, abox.y + abox.height / 2);
  else await page.mouse.click(abox.x + abox.width - 20, abox.y + abox.height / 2);
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${LABEL}-${name}-arabic.png` });
  await ctx.close();
}
await browser.close();
console.log('shots done');
