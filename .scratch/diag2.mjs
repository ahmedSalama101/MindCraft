import { chromium } from '@playwright/test';
const BASE = process.argv[2];
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
await page.goto(BASE + '/?editor=codemirror', { waitUntil: 'load' });
await page.waitForTimeout(2500);
await page.getByText('Welcome to MindCraft').first().click();
await page.waitForSelector('.cm-content', { timeout: 15000 });
await page.waitForTimeout(600);
const line = page.locator('.cm-line').nth(3);
const box = await line.boundingBox();
await page.mouse.click(box.x + 40, box.y + box.height / 2);
await page.waitForTimeout(300);
await page.keyboard.type('PERSIST');
await page.waitForTimeout(2500);
const badge = await page.evaluate(() => document.body.innerText.match(/Saved|Not saved|Saving/)?.[0] ?? null);
await page.reload({ waitUntil: 'load' });
await page.waitForTimeout(2500);
const survived = await page.evaluate(() => document.body.innerText.includes('PERSIST'));
const notes = await page.evaluate(async () => {
  const db = await new Promise((res) => { const r = indexedDB.open('mindcraft'); r.onsuccess = () => res(r.result); });
  const keys = await new Promise((res) => { const tx = db.transaction('docs','readonly'); const rq = tx.objectStore('docs').getAllKeys(); rq.onsuccess = () => res(rq.result); });
  const get = (k) => new Promise((res) => { const tx = db.transaction('docs','readonly'); const rq = tx.objectStore('docs').get(k); rq.onsuccess = () => res(rq.result ? rq.result.value : null); });
  const out = [];
  for (const k of keys) {
    const v = await get(k);
    if (v && Array.isArray(v.notes)) out.push({ key: k, has: v.notes.some((n) => (n.content || '').includes('PERSIST')), count: v.notes.length });
  }
  return { keys, spaces: out };
});
console.log(JSON.stringify({ badge, survivedInList: survived, notes }, null, 1).slice(0, 1500));
await browser.close();
