/** Keeping a preview honest: the build the browser is running is the build that is live.
 *
 *  A preview is served from GitHub Pages, which puts a ten-minute HTTP cache on every file including the
 *  HTML. The app also registers a service worker for offline use, and that worker answers static assets from
 *  its cache first. Between the two, a person who opens the preview can be reading the build from before the
 *  last publish and have no way to tell: the link looks the same, the page looks the same, and a refresh does
 *  not help. That is what happened to Ahmed at 5:03pm, and it is the reason this module exists.
 *
 *  So on a preview path the app does two things the installed app does not: it removes the offline copy
 *  (a preview has nothing to be offline with), and it compares the build it is running with the build id
 *  published beside it, reloading once into the new one when they differ.
 *
 *  Pure where it can be: `needsReload` is a value a test can check. The rest is browser plumbing.
 */

/** The id this build was made with, baked in at build time. Empty when the build did not set one, which is
 *  every build except the preview: a mismatch against an empty id is not a mismatch. */
export const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "";

/** Whether this build is the preview rather than the app. The base path is the one thing that says so. */
export const IS_PREVIEW = (process.env.NEXT_PUBLIC_BASE_PATH ?? "").includes("/preview/");

/** What a published build id is: digits, and nothing else. A CDN error page served with a 200 is not an id,
 *  and a page that treated one as an id would reload itself into `?v=<!DOCTYPE html>` and do it again on
 *  every load. Anything that does not look like an id is treated as "the read failed", which is the case
 *  the page already knows how to survive. */
export function looksLikeBuildId(id: string): boolean {
  return /^\d{1,20}$/.test(id);
}

/** Whether a page running `running` should reload into `live`. Two empty ids are not a reason to reload, and
 *  neither is a failed read: a preview that reloads itself because the id file was missing would be a page
 *  that never settles. */
export function needsReload(running: string, live: string): boolean {
  return looksLikeBuildId(running) && looksLikeBuildId(live) && running !== live;
}

/** Whether this load is the one that should reload, or one that has already tried.
 *
 *  A reload is only ever worth doing once per live build. The page reloads into `?v=<live>`, and that URL
 *  is only fresh if a cache answers it with the new build: GitHub Pages puts ten minutes on the HTML, and
 *  if the same old page comes back, a second reload would ask for the same URL again and the tab would load
 *  nothing at all. So a page that is already on `?v=<live>`, or a tab that has already reloaded for this
 *  id (sessionStorage, so it lasts as long as the tab does), stays where it is. */
export function shouldReload(running: string, live: string, href: string, tried: string | null): boolean {
  if (!needsReload(running, live)) return false;
  if (tried === live) return false;
  try {
    if (new URL(href).searchParams.get("v") === live) return false;
  } catch {
    return false;
  }
  return true;
}

/** Which build this tab has already reloaded for. Session storage, because the answer is about this tab:
 *  a new tab is a new chance to land on the live build. */
const TRIED_KEY = "mindcraft:preview-fresh";
function readTried(): string | null {
  try { return sessionStorage.getItem(TRIED_KEY); } catch { return null; }
}
function rememberTried(live: string): void {
  try { sessionStorage.setItem(TRIED_KEY, live); } catch { /* nothing to remember it with */ }
}

/** Where the published id lives, beside the preview rather than inside the build: a file the build itself
 *  cannot know the name of. */
export function buildIdUrl(base: string, stamp: number): string {
  return `${base}/build-id.txt?t=${stamp}`;
}

/** The preview's own URL with a version on it, so the request misses every cache between here and the
 *  server instead of being answered by the one that just served the old build. */
export function versionedUrl(href: string, id: string): string {
  const url = new URL(href);
  url.searchParams.set("v", id);
  return url.toString();
}

/** Remove the offline copy and reload once into the live build, if it differs from this one.
 *
 *  Called on a preview's first paint and whenever the tab comes back into view: a person who left the tab
 *  open overnight should find the build from this morning, not the one from last night.
 */
export async function keepPreviewFresh(base: string): Promise<void> {
  if (!IS_PREVIEW) return;
  // Only the preview's own registrations, and no cache of anybody else's. The preview is a path on the same
  // origin as the installed app, and a cleanup that took every registration and every cache on the origin
  // would take the app's offline copy with it: opening a preview would quietly break the app he relies on.
  // The app's worker is registered at the site root with the app's own cache name, and neither is ours to
  // touch from here.
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    for (const reg of regs) {
      if (isOurs(reg.scope, base)) await reg.unregister();
    }
  } catch { /* a browser without a service worker, or one that refuses: nothing to clean */ }
  try {
    for (const key of await caches.keys()) {
      if (isPreviewCache(key)) await caches.delete(key);
    }
  } catch { /* nothing readable to clean */ }
  try {
    const res = await fetch(buildIdUrl(base, Date.now()), { cache: "no-store" });
    if (!res.ok) return;
    const live = (await res.text()).trim();
    if (shouldReload(BUILD_ID, live, window.location.href, readTried())) {
      rememberTried(live);
      window.location.replace(versionedUrl(window.location.href, live));
    }
  } catch { /* offline, or the file is not there: the build that is running is the build there is */ }
}

/** Whether a worker registration belongs to the preview rather than to the app. The preview's scope is its
 *  own path; the app's is the site root, which a preview must never unregister. */
export function isOurs(scope: string, base: string): boolean {
  const path = base.replace(/\/$/, "") + "/";
  try {
    return new URL(scope).pathname.startsWith(path);
  } catch {
    return false;
  }
}

/** Cache names the preview created for itself. A preview worker takes a name of its own (public/sw.js), so a
 *  preview can clear what it cached without touching the app's offline copy. */
export function isPreviewCache(name: string): boolean {
  return name.startsWith("mindcraft-preview");
}
