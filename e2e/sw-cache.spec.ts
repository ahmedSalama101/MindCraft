import { expect, test, type Page } from "@playwright/test";

/**
 * The offline copy is the one part of this app that can keep showing an error page after the site itself is
 * healthy again, and it only runs in a browser: the worker has to install, take control and be asked for a
 * page. These tests drive the real static export for that reason.
 *
 * The failure they are about: the fetch handler used to cache whatever came back, including a 404 the host
 * serves in the seconds a deploy swaps the tree. That 404 stayed under the app's own URL and the offline
 * fallback handed it back later, so the app looked gone when it was fine.
 */
const CACHE = "mindcraft-v1";

async function installAndControl(page: Page): Promise<void> {
  await page.goto("/");
  await page.waitForFunction(() => !!navigator.serviceWorker.controller, null, { timeout: 30_000 });
}

/** Every entry the worker holds, with the status it stored. */
async function cachedStatuses(page: Page): Promise<{ url: string; status: number }[]> {
  return page.evaluate(async (name) => {
    const cache = await caches.open(name);
    const out: { url: string; status: number }[] = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      out.push({ url: req.url, status: res ? res.status : -1 });
    }
    return out;
  }, CACHE);
}

test("a 404 the host serves is not kept, and the app still works offline", async ({ page, context }) => {
  await installAndControl(page);
  await page.reload();
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);

  const warmed = await cachedStatuses(page);
  expect(warmed.length).toBeGreaterThan(0);
  expect(warmed.filter((e) => e.status !== 200)).toEqual([]);

  // A path inside the worker's scope that the host answers with a 404, as it does mid-deploy.
  const missing = `/not-a-page-${Date.now()}`;
  const res = await page.goto(missing);
  expect(res?.status()).toBe(404);

  const after = await cachedStatuses(page);
  expect(after.filter((e) => e.url.endsWith(missing))).toEqual([]);
  expect(after.filter((e) => e.status !== 200)).toEqual([]);

  // And with the cache clean, the app still opens with no network at all.
  await page.goto("/");
  await context.setOffline(true);
  await page.reload();
  await expect(page.getByPlaceholder(/^Search notes/)).toBeVisible();
  await context.setOffline(false);
});

test("a 404 an older worker cached is replaced the next time the app loads", async ({ page }) => {
  await installAndControl(page);
  const app = new URL("/", page.url()).href;
  await page.evaluate(
    async ({ name, url }) => {
      const cache = await caches.open(name);
      await cache.put(url, new Response("<!doctype html><title>404</title>seeded-not-found", { status: 404 }));
    },
    { name: CACHE, url: app },
  );

  const res = await page.reload();
  expect(res?.status()).toBe(200);
  await expect(page.getByPlaceholder(/^Search notes/)).toBeVisible();
  expect(await page.content()).not.toContain("seeded-not-found");

  const entries = await cachedStatuses(page);
  expect(entries.find((e) => e.url === app)?.status).toBe(200);
});
