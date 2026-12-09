import { chromium } from '@playwright/test';
const BASE = process.argv[2];
const SHOTS = '/downloads/proto-codemirror';
const AR = { title: 'ملاحظة عربية', content: '# ملاحظة عربية\n\nده **نص عريض** وده *مائل*، وفيه [[فكرة]] كمان.\n\n- عنصر أول\n- عنصر تاني\n\n> اقتباس عربي\n' };
const seed = async (page) => {
  await page.evaluate(async (extraNotes) => {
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
  }, [AR]);
};
const readStored = (page) => page.evaluate(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mindcraft'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const get = (key) => new Promise((res, rej) => { const tx = db.transaction('docs', 'readonly'); const rq = tx.objectStore('docs').get(key); rq.onsuccess = () => res(rq.result ? rq.result.value : null); rq.onerror = () => rej(rq.error); });
  const spaces = await get('spaces');
  const ws = await get('workspace:' + spaces.spaces[0].id);
  return ws.notes.map((n) => ({ id: n.id, title: n.title, content: n.content }));
});
const out = {};
const browser = await chromium.launch({ channel: 'chrome' });
for (const [name, opts] of [['desktop-1280', { viewport: { width: 1280, height: 900 } }], ['phone-390', { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 3 }]]) {
  const ctx = await browser.newContext(opts);
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await page.goto(BASE + '/', { waitUntil: 'load' });
  await page.waitForTimeout(2500);
  await seed(page);
  await page.goto(BASE + '/?editor=codemirror', { waitUntil: 'load' });
  await page.waitForTimeout(2000);
  // open the welcome note from the list
  await page.getByText('Welcome to MindCraft').first().click();
  await page.waitForSelector('.cm-content', { timeout: 15000 });
  await page.waitForTimeout(800);
  const before = await readStored(page);
  const welcome = before.find((n) => n.title === 'Welcome to MindCraft');
  // tap a line and type, to prove the tap lands and the keystrokes go into the note
  const line = page.locator('.cm-line').nth(3);
  const box = await line.boundingBox();
  if (opts.isMobile) await page.touchscreen.tap(box.x + 30, box.y + box.height / 2);
  else await page.mouse.click(box.x + 30, box.y + box.height / 2);
  await page.waitForTimeout(300);
  await page.keyboard.type(' typed in codemirror');
  await page.waitForTimeout(1200);
  await page.screenshot({ path: `${SHOTS}/flag-${name}-en-typing.png` });
  const afterType = await readStored(page);
  const typedNote = afterType.find((n) => n.id === welcome.id);
  out[name + ':typed'] = typedNote.content.includes('typed in codemirror');
  out[name + ':savedContent'] = typedNote.content.slice(0, 400);
  // undo inside the surface
  await page.keyboard.press('Control+z');
  await page.waitForTimeout(800);
  const afterUndo = await readStored(page);
  out[name + ':undoRestored'] = afterUndo.find((n) => n.id === welcome.id).content === welcome.content;
  await page.keyboard.press('Control+Shift+z');
  await page.waitForTimeout(600);
  // the Arabic note
  await page.goBack().catch(() => {});
  await page.goto(BASE + '/?editor=codemirror', { waitUntil: 'load' });
  await page.waitForTimeout(1500);
  await page.getByText('ملاحظة عربية').first().click();
  await page.waitForSelector('.cm-content', { timeout: 15000 });
  await page.waitForTimeout(800);
  const aline = page.locator('.cm-line').nth(2);
  const abox = await aline.boundingBox();
  if (opts.isMobile) await page.touchscreen.tap(abox.x + abox.width - 30, abox.y + abox.height / 2);
  else await page.mouse.click(abox.x + abox.width - 30, abox.y + abox.height / 2);
  await page.waitForTimeout(300);
  await page.keyboard.type(' كمان');
  await page.waitForTimeout(900);
  await page.screenshot({ path: `${SHOTS}/flag-${name}-ar.png` });
  out[name + ':errors'] = errors;
  await ctx.close();
}
await browser.close();
console.log(JSON.stringify(out, null, 1));
