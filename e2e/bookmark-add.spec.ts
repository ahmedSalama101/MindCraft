import { mkdir } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { goToSection, noteRow, openApp, readWorkspace, setMode, waitForWorkspace } from "./helpers";

/**
 * Adding a bookmark from inside the app: the dialog, the three ways in, the page title it reads, and the
 * two things that must not happen (a second copy of the same link, a name the person typed being replaced).
 *
 * The reader service is answered by the test, not the network: what is under test is what the app does with
 * an answer, and a live third party would make the suite depend on its uptime and its speed. The request
 * that leaves the page is recorded, so the URL and the headers it sends are asserted rather than assumed.
 *
 * The pictures are in /tmp/shots/bookmarks; they are for a person to look at, not a baseline.
 */
const SHOTS = "/tmp/shots/bookmarks";

// The app registers a service worker, and a request a worker handles never reaches page.route: the reader
// service's answer would come from the real network instead of the stub. The worker is not what these tests
// are about, so it is off for this file only.
test.use({ serviceWorkers: "block" });

async function steady(page: Page, width = 1280, height = 900): Promise<void> {
  await page.setViewportSize({ width, height });
  await page.emulateMedia({ colorScheme: "dark", reducedMotion: "reduce" });
  await page.addStyleTag({ content: "*,*::before,*::after{animation:none!important;transition:none!important}" });
}

async function shot(page: Page, name: string): Promise<void> {
  await mkdir(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** The reader service, answered here. `title: null` with a 500 is the case where it cannot read the page. */
async function stubReader(
  page: Page,
  title: string | null,
  options: { content?: string; delayMs?: number; status?: number } = {},
): Promise<{ url: string; accept?: string; timeout?: string }[]> {
  const asked: { url: string; accept?: string; timeout?: string }[] = [];
  // The service's own CORS answer, so the browser accepts what the stub returns: a fulfilled response
  // without these headers is refused by the page exactly as an unreadable server would be.
  const cors = {
    "access-control-allow-origin": "*",
    "access-control-allow-headers": "accept, x-timeout",
    "access-control-allow-methods": "GET, OPTIONS",
  };
  await page.route("https://r.jina.ai/**", async (route) => {
    const request = route.request();
    if (request.method() === "OPTIONS") {
      await route.fulfill({ status: 204, headers: cors });
      return;
    }
    const headers = request.headers();
    asked.push({ url: request.url(), accept: headers["accept"], timeout: headers["x-timeout"] });
    if (options.delayMs) await new Promise((resolve) => setTimeout(resolve, options.delayMs));
    const status = options.status ?? 200;
    if (status !== 200) {
      await route.fulfill({ status, headers: cors, contentType: "application/json", body: "{}" });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: cors,
      contentType: "application/json",
      body: JSON.stringify({
        code: 200,
        status: 20000,
        data: title === null && !options.content ? null : { title, ...(options.content ? { content: options.content } : {}) },
      }),
    });
  });
  return asked;
}

const dialog = (page: Page) => page.getByRole("dialog", { name: "Add a bookmark" });
// Scoped to the dialog: the editor's own bar has a "Link" button, and an unscoped label lookup finds both.
const linkField = (page: Page) => dialog(page).getByLabel("Link");
const nameField = (page: Page) => dialog(page).getByLabel("Name");
const aside = (page: Page) => page.locator("aside");

async function openFromPlus(page: Page): Promise<void> {
  await page.getByRole("button", { name: "New", exact: true }).click();
  await page.getByRole("menuitem", { name: "New bookmark…", exact: true }).click();
  await expect(dialog(page)).toBeVisible();
}

/** A device with one ordinary note in it, and that note open, so "the editor is closed afterwards" means
 *  something. */
async function withANoteOpen(page: Page): Promise<string> {
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the app's own first write");
  const seeded = (await readWorkspace(page)).notes[0];
  await noteRow(page, seeded.title).first().click();
  await expect(page.getByRole("button", { name: "Back to notes", exact: true })).toBeVisible();
  return seeded.title;
}

test("the + menu's New bookmark… saves the link under the page's own title, and the note stays closed", async ({ page }) => {
  await steady(page);
  const noteTitle = await withANoteOpen(page);
  const asked = await stubReader(page, "How to brew coffee", { content: "Grind the beans.\n\nPour the water." });

  await openFromPlus(page);
  await linkField(page).fill("https://example.com/brew");
  await expect(nameField(page)).toHaveValue("How to brew coffee");
  await expect(page.getByText("The page came back. Its name and its text go into the bookmark.")).toBeVisible();
  await expect(page.getByText("The link is sent to r.jina.ai to read the page. Nothing else is sent.")).toBeVisible();
  await shot(page, "01-dialog");

  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByText("Added “How to brew coffee”.")).toBeVisible();
  // The note the person had open is closed, and the bookmark did not open in its place: the list is where
  // the new row is.
  await expect(page.getByText("Select a note, or create one.")).toBeVisible();
  await expect(aside(page).getByText("How to brew coffee", { exact: true })).toBeVisible();
  await expect(aside(page).getByText("example.com", { exact: true })).toBeVisible();
  await shot(page, "02-added-row");

  await waitForWorkspace(
    page,
    (w) => w.notes.some((n) => n.folder === "Bookmarks" && n.content === "https://example.com/brew\n\nGrind the beans.\n\nPour the water." && n.title === "How to brew coffee"),
    "the bookmark note, holding the link and the page, named after the page",
  );
  // The request the page actually made: the link in the path, JSON asked for, ten seconds of budget.
  expect(asked).toHaveLength(1);
  expect(asked[0].url).toBe("https://r.jina.ai/https://example.com/brew");
  expect(asked[0].accept).toBe("application/json");
  expect(asked[0].timeout).toBe("10");
  // The note that was open before is untouched.
  expect((await readWorkspace(page)).notes.some((n) => n.title === noteTitle)).toBe(true);
});

test("the palette's Add bookmark… opens the same dialog", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await page.keyboard.press("Control+k");
  const search = page.getByPlaceholder("Search notes or run a command");
  await expect(search).toBeVisible();
  await search.fill("bookmark");
  // The palette row carries its hint beside the label, so its accessible name is "Add bookmark… link". It is
  // an option in the palette's listbox, which is what the arrow keys move through and what Enter runs.
  await page.getByRole("option", { name: /^Add bookmark/ }).click();
  await expect(dialog(page)).toBeVisible();
  await shot(page, "03-palette");
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
});

test("a link that is already saved opens the existing bookmark instead of adding a second one", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await stubReader(page, "How to brew coffee");

  await openFromPlus(page);
  await linkField(page).fill("https://example.com/brew");
  await expect(nameField(page)).toHaveValue("How to brew coffee");
  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  await waitForWorkspace(page, (w) => w.notes.filter((n) => n.folder === "Bookmarks").length === 1, "one bookmark");

  // The same page written differently: www., http, a trailing slash.
  await openFromPlus(page);
  await linkField(page).fill("http://www.example.com/brew/");
  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(page.getByRole("status")).toContainText("That link is already in your bookmarks: “How to brew coffee”.");
  await shot(page, "04-duplicate");

  await page.getByRole("button", { name: "Open it", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Back to notes", exact: true })).toBeVisible();
  expect((await readWorkspace(page)).notes.filter((n) => n.folder === "Bookmarks")).toHaveLength(1);
});

test("a link that is not a link says so, and the dialog stays open", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await openFromPlus(page);
  await linkField(page).fill("the page about coffee");
  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  // Scoped: Next.js keeps its own route announcer as a second alert on the page.
  await expect(dialog(page).getByRole("alert")).toContainText("That does not look like a link.");
  await expect(dialog(page)).toBeVisible();
  await shot(page, "05-bad-link");
  expect((await readWorkspace(page)).notes.filter((n) => n.folder === "Bookmarks")).toHaveLength(0);
});

test("a name typed before the title arrives is not replaced by it", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await stubReader(page, "How to brew coffee", { delayMs: 1500, content: "Grind the beans." });

  await openFromPlus(page);
  await linkField(page).fill("https://example.com/brew");
  await nameField(page).fill("My own name");
  // The page does arrive; the field keeps what the person typed.
  await expect(page.getByText("The page came back. Its name and its text go into the bookmark.")).toBeVisible({ timeout: 15_000 });
  await expect(nameField(page)).toHaveValue("My own name");
  await shot(page, "06-typed-name");

  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  await waitForWorkspace(
    page,
    (w) => w.notes.some((n) => n.folder === "Bookmarks" && n.title === "My own name"),
    "the bookmark under the name the person typed",
  );
});

test("a page that cannot be read is still a bookmark, and says so", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await stubReader(page, null, { status: 422 });

  await openFromPlus(page);
  await linkField(page).fill("https://example.com/brew");
  await expect(page.getByText("The page could not be read, so the bookmark keeps the link alone.")).toBeVisible();
  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  // The link, and a line saying the page could not be read: never an empty note, never a failed add.
  await waitForWorkspace(
    page,
    (w) => w.notes.some((n) => n.folder === "Bookmarks" && n.title === "example.com · brew"
      && n.content === "https://example.com/brew\n\n> This page could not be read. Open the link to read it."),
    "the link-only bookmark that says the page could not be read",
  );
  // The row is a bookmark's own row, whose name is the second thing in its button, so it is reached by the
  // text rather than by `noteRow`, which looks for an ordinary note row.
  await aside(page).getByText("example.com · brew", { exact: true }).click();
  await page.getByRole("button", { name: "Read", exact: true }).first().click();
  await expect(page.getByText("This page could not be read. Open the link to read it.")).toBeVisible();
  await shot(page, "07-unreadable");
});

test("the empty Bookmarks pane's Save a link opens the dialog", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await goToSection(page, "bookmarks");
  await expect(page.getByText("Nothing saved yet")).toBeVisible();
  await page.getByRole("button", { name: "Save a link", exact: true }).click();
  await expect(dialog(page)).toBeVisible();
  await shot(page, "08-save-a-link");
});

test("the page's text arrives after the note exists, and the bookmark is a bookmark before it does", async ({ page }) => {
  await steady(page);
  await openApp(page);
  await stubReader(page, "How to brew coffee", { delayMs: 3000, content: "Grind the beans.\n\nPour the water." });

  await openFromPlus(page);
  await linkField(page).fill("https://example.com/brew");
  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  // Nothing waited for the page: the row is in the list, under the name the address gave it, while the read
  // is still running.
  await expect(aside(page).getByText("example.com · brew", { exact: true })).toBeVisible();
  await shot(page, "09-before-the-page");

  // Then the page is written into the note it was already in, and the name with it.
  await waitForWorkspace(
    page,
    (w) => w.notes.some((n) => n.folder === "Bookmarks" && n.title === "How to brew coffee"
      && n.content === "https://example.com/brew\n\nGrind the beans.\n\nPour the water."),
    "the page written into the bookmark that already existed",
  );
});

test("an Arabic page is stored as it was written and reads from the right", async ({ page }) => {
  const arabic = "**ٱلْخَطُّ ٱلْعَرَبِيّ** هو فنُّ الكتابة.\n\n> «العلمُ نورٌ»\n\nالكلمات ١٢٣٤٥.";
  await steady(page);
  await openApp(page);
  await stubReader(page, "خط عربي", { content: arabic });

  await openFromPlus(page);
  await linkField(page).fill("https://example.com/arabic");
  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  // Stored exactly as it came: no re-encoding, no stripped marks, no direction marks added.
  await waitForWorkspace(
    page,
    (w) => w.notes.some((n) => n.folder === "Bookmarks" && n.content === `https://example.com/arabic\n\n${arabic}`),
    "the Arabic page stored as it came",
  );

  await aside(page).getByText("خط عربي", { exact: true }).click();
  await page.getByRole("button", { name: "Read", exact: true }).first().click();
  const paragraph = page.locator(".prose-md p").filter({ hasText: "هو فنُّ الكتابة" }).first();
  await expect(paragraph).toBeVisible();
  // The line reads from the right, not the left: the reader decides each block's direction from its own
  // first strong character, so an Arabic paragraph in an English note is not laid out as an English one.
  const side = await paragraph.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const node = walker.nextNode();
    if (!node || !node.textContent) return null;
    const range = document.createRange();
    range.setStart(node, 0);
    range.setEnd(node, Math.min(4, node.textContent.length));
    const start = range.getBoundingClientRect();
    const box = el.getBoundingClientRect();
    return { fromRight: Math.round(box.right - start.right), fromLeft: Math.round(start.left - box.left) };
  });
  expect(side).not.toBeNull();
  expect(side!.fromRight).toBeLessThan(side!.fromLeft);
  await shot(page, "10-arabic");
});

/** A 96×96 gradient, 594 bytes: over the tracking-pixel floor the clip applies, small enough to keep here
 *  rather than in a fixture file whose absence would look like a passing test. */
const PICTURE_BASE64 =
  "iVBORw0KGgoAAAANSUhEUgAAAGAAAABgEAIAAAA9ajwsAAAAIGNIUk0AAHomAACAhAAA+gAAAIDoAAB1MAAA6mAAADqYAAAXcJy6UTwAAAAGYktHRP///////wlY99wAAAHbSURBVHja7d2xTQNREATQ2wMRUAC04f5IHNKIyb8LsENyd0PC0cNOsEJ6rwRrtTN7J9u1bdt2Pm/Q8rxf63Z8+SBoDtDTdb//XnwQ9AfIBqKtXr9ffj7efRAkEWYDEUWYDkT/CtvvOhDBBqqbCMMVxlCELc+BsIGY7EAGiGQDiTCiM94GIttABoj+AC3PgUgjTAdChDE1QCKMJMI8ByKNMB0IEcZMhC0PEok2UIkwRBiTJdoA0T/jbSCyDuRVBsEALRGGCGPyCrOBSDqQ50CIMOYiTIkmusKc8UQdSIQRdSARhjOewQHyzVSCCCsRhghj8Ix3hZFFmA5EVKJtIIIBUqJJIsyrDKIN5FUG2RUmwshKtAEi6kBeZZB0IBGGCGMuwvxONNEVZgMRdSADRBhhBoioROtAuMIYirASYdhADJ7xngORbCCvMog6kAgj20AiDCWaqQgzQERXmOdApBGmAyHCmLvCDBD9AfIciHAD6UD0O5CfdyG+wgwQQQcSYWRnvAhDhDGiHqfPejt8ELQjzF9ekkSYb6YSdiCvMggjzACRbCAdiOiMF2FEAyTC6Heg5VUGIgwRxj894321mWgDlR9XIIowG4jkCtOBcIUx2IE8B6KtjuNifGj7A9bHJ8ygdxqwAAAAAElFTkSuQmCC";

/** The proxy the clip fetches pictures through (lib/clip-pictures.ts). */
const PROXY = "https://images.weserv.nl/**";

test("a clipped page keeps its pictures, and the note draws them from the device", async ({ page }) => {
  await steady(page);
  await withANoteOpen(page);
  await stubReader(page, "How to brew coffee", { content: "Grind the beans.\n\n![the grinder](/img/grinder.png)\n\nPour the water." });

  const asked: { url: string; cookie?: string; referer?: string }[] = [];
  await page.route(PROXY, async (route) => {
    const request = route.request();
    asked.push({ url: request.url(), cookie: request.headers()["cookie"], referer: request.headers()["referer"] });
    await route.fulfill({
      status: 200,
      headers: { "access-control-allow-origin": "*" },
      contentType: "image/png",
      body: Buffer.from(PICTURE_BASE64, "base64"),
    });
  });

  await openFromPlus(page);
  await linkField(page).fill("https://example.com/brew");
  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  // The picture is on the device, and the note points at that copy rather than at the web.
  await waitForWorkspace(
    page,
    (w) => (w.notes.find((n) => n.title === "How to brew coffee")?.content ?? "").includes("attach:"),
    "the picture stored on the device",
  );
  const body = (await readWorkspace(page)).notes.find((n) => n.title === "How to brew coffee")!.content;
  expect(body).toContain("![the grinder](attach:");
  expect(body).toContain("Grind the beans.");
  expect(body).toContain("Pour the water.");
  // Nothing says a picture was lost, because none was.
  expect(body).not.toContain("could not be saved");

  // Asked once, through the proxy, for the address resolved against the page, carrying nothing about the
  // person reading it.
  expect(asked).toHaveLength(1);
  expect(asked[0].url).toContain("url=example.com%2Fimg%2Fgrinder.png");
  expect(asked[0].cookie).toBeUndefined();
  expect(asked[0].referer).toBeUndefined();

  // And the note shows it. The picture is a blob from the local store, so opening the note asks the network
  // for nothing: the request count is still one.
  // The row in the Bookmarks list is the way in: adding a bookmark leaves the app on that tab, and the row
  // is the bookmark itself rather than a note row in the tree.
  await page.locator("aside").getByText("How to brew coffee", { exact: true }).first().click();
  // Read mode is the mode that draws a note. The live editor shows an attachment as a link, which is what it
  // does for a pasted picture too, and is not something this change moves.
  await setMode(page, "read");
  const picture = page.locator('img[src^="blob:"]').first();
  await expect(picture).toBeVisible();
  await expect(picture).toHaveAttribute("src", /^blob:/);
  expect(asked).toHaveLength(1);
  await shot(page, "11-clip-with-picture");
});

test("a picture that cannot be fetched leaves a link and one line saying so, not a broken picture", async ({ page }) => {
  await steady(page);
  await withANoteOpen(page);
  await stubReader(page, "How to brew coffee", { content: "Grind the beans.\n\n![the grinder](/img/grinder.png)" });
  await page.route(PROXY, async (route) => {
    await route.fulfill({ status: 404, headers: { "access-control-allow-origin": "*" }, contentType: "text/plain", body: "no" });
  });

  await openFromPlus(page);
  await linkField(page).fill("https://example.com/brew");
  await page.getByRole("button", { name: "Add bookmark", exact: true }).click();
  await expect(dialog(page)).toHaveCount(0);

  await waitForWorkspace(
    page,
    (w) => (w.notes.find((n) => n.title === "How to brew coffee")?.content ?? "").includes("could not be saved"),
    "the note saying the picture was not kept",
  );
  const body = (await readWorkspace(page)).notes.find((n) => n.title === "How to brew coffee")!.content;
  expect(body).toContain("1 picture on this page could not be saved for reading offline");
  expect(body).toContain("Grind the beans.");
  expect(body).not.toContain("attach:");
  expect(body).not.toContain("/img/grinder.png");

  await page.locator("aside").getByText("How to brew coffee", { exact: true }).first().click();
  await expect(page.getByText("could not be saved for reading offline")).toBeVisible();
  await expect(page.locator('img[src^="blob:"]')).toHaveCount(0);
});
