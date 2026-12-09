import { chromium } from '@playwright/test';
const BASE = process.argv[2];
const browser = await chromium.launch({ channel: 'chrome' });
const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
const logs = [];
page.on('console', (m) => logs.push(m.type() + ': ' + m.text().slice(0, 200)));
page.on('pageerror', (e) => logs.push('pageerror: ' + String(e).slice(0, 200)));
await page.goto(BASE + '/?editor=codemirror', { waitUntil: 'load' });
await page.waitForTimeout(2500);
await page.getByText('Welcome to MindCraft').first().click();
await page.waitForSelector('.cm-content', { timeout: 15000 });
await page.waitForTimeout(600);
const line = page.locator('.cm-line').nth(3);
const box = await line.boundingBox();
await page.mouse.click(box.x + 40, box.y + box.height / 2);
await page.waitForTimeout(300);
await page.keyboard.type('ZZ');
await page.waitForTimeout(2500);
const info = await page.evaluate(() => ({
  doc: document.querySelector('.cm-content')?.textContent?.includes('ZZ'),
  active: document.activeElement?.className,
}));
const stored = await page.evaluate(async () => {
  const db = await new Promise((res) => { const r = indexedDB.open('mindcraft'); r.onsuccess = () => res(r.result); });
  const get = (k) => new Promise((res) => { const tx = db.transaction('docs','readonly'); const rq = tx.objectStore('docs').get(k); rq.onsuccess = () => res(rq.result ? rq.result.value : null); });
  const spaces = await get('spaces'); const ws = await get('workspace:' + spaces.spaces[0].id);
  return ws.notes.find((n) => n.title === 'Welcome to MindCraft')?.content.includes('ZZ') ?? null;
});
console.log(JSON.stringify({ info, stored, logs: logs.slice(0, 10) }, null, 1));
await browser.close();
