import { chromium } from '@playwright/test';
const BASE = 'http://127.0.0.1:4321';
const browser = await chromium.launch({ channel: 'chrome' });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const logs = [];
page.on('console', (m) => logs.push(m.type() + ': ' + m.text()));
page.on('pageerror', (e) => logs.push('pageerror: ' + e.message));
await page.goto(BASE + '/', { waitUntil: 'load' });
await page.waitForTimeout(2500);
const noteId = await page.evaluate(async () => {
  const db = await new Promise((res, rej) => { const r = indexedDB.open('mindcraft'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const get = (key) => new Promise((res, rej) => { const tx = db.transaction('docs', 'readonly'); const rq = tx.objectStore('docs').get(key); rq.onsuccess = () => res(rq.result ? rq.result.value : null); rq.onerror = () => rej(rq.error); });
  const spaces = await get('spaces');
  const id = spaces.spaces[0].id;
  const ws = await get('workspace:' + id);
  return ws.notes[0].id;
});
await page.goto(BASE + '/proto/codemirror/?note=' + noteId, { waitUntil: 'load' });
await page.waitForTimeout(1200);
const state = await page.evaluate(() => {
  const content = document.querySelector('.cm-content');
  const line = document.querySelector('.cm-line');
  const cs = content ? getComputedStyle(content) : null;
  const ls = line ? getComputedStyle(line) : null;
  return {
    hasContent: Boolean(content),
    text: content ? content.textContent.slice(0, 120) : null,
    whiteSpace: cs ? cs.whiteSpace : null,
    lineCount: document.querySelectorAll('.cm-line').length,
    lineHeight: ls ? ls.lineHeight : null,
    stylesInjected: document.querySelectorAll('style').length,
    styleTags: [...document.querySelectorAll('style')].map((s) => (s.textContent || '').slice(0, 60)),
    editorHeight: document.querySelector('.cm-editor') ? document.querySelector('.cm-editor').getBoundingClientRect().height : null,
    csp: document.querySelector('meta[http-equiv="Content-Security-Policy"]')?.content?.slice(0, 200),
  };
});
console.log(JSON.stringify({ noteId, state, logs: logs.slice(0, 20) }, null, 2));
await browser.close();
