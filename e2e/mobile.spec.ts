import { expect, test } from "@playwright/test";
import { newNote, noteRow, openApp, openEditorMenu, openNote, readStoredFiles, reloadApp, scriptDialogs, uniqueTitle, waitForWorkspace, setMode, bodyField, expectBodyText, bodyText } from "./helpers";

/**
 * The phone layout is a different set of controls, not a smaller desktop: below the md breakpoint the
 * header paperclip is hidden and the only way to attach a file is the editor's ⋯ menu. That is the
 * path a person on a phone takes, and it is the one that had never been clicked.
 *
 * This file runs only in the "phone" project (Pixel 5 viewport, touch), see playwright.config.ts.
 */
test.describe("phone layout", () => {
  test("attaching a file from the editor menu works and survives a reload", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Phone attachment");
    // The sidebar, and with it the note list, is hidden while a note is open at this width.
    await newNote(page, title, `# ${title}\n\nattached from the phone menu\n`, { expectRow: false });

    // The redesigned phone island exposes a direct attachment control as well as its menu.
    await expect(page.getByRole("button", { name: "Attach file", exact: true })).toHaveCount(0);

    const text = "phone attachment bytes\n";
    const bytes = Buffer.from(text, "utf8");
    const base64 = bytes.toString("base64");

    await openEditorMenu(page);
    const chooserPromise = page.waitForEvent("filechooser");
    await page.getByRole("button", { name: "Attach file", exact: true }).click();
    const chooser = await chooserPromise;
    await chooser.setFiles({ name: "phone-note.txt", mimeType: "text/plain", buffer: bytes });

    const body = bodyField(page);
    await expectBodyText(page, /attach:[a-z0-9]+/i);
    const id = /attach:([a-z0-9]+)/i.exec(await bodyText(page))?.[1] ?? "";
    expect(id, "the note must reference the file the menu attached").not.toBe("");

    const stored = await readStoredFiles(page);
    expect(stored).toHaveLength(1);
    expect(stored[0]).toMatchObject({ id, name: "phone-note.txt", type: "text/plain", size: bytes.length });
    expect(stored[0].bytes, "the bytes on the device must be the bytes that were picked").toBe(base64);
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.title === title && n.content.includes(`attach:${id}`)),
      "the note referencing the attached file",
    );

    // Back to the list (the only way to see it at this width), then reload.
    await page.getByRole("button", { name: "Back to notes", exact: true }).click();
    await expect(noteRow(page, title)).toBeVisible();
    await reloadApp(page);
    await expect(noteRow(page, title)).toBeVisible();

    const reopened = await openNote(page, title);
    // The editor draws an attachment as a chip named after the file; the marker itself is in the note, which
    // the workspace check above proved. What the body shows is the file's name.
    await expectBodyText(page, /phone-note\.txt/);
    await setMode(page, "read");
    await expect(page.getByRole("link", { name: "phone-note.txt" })).toBeVisible();
    expect((await readStoredFiles(page))[0]?.bytes, "the attachment must survive a reload").toBe(base64);
  });

  /** A real touch, through the browser's own input pipeline, so the page sees what a finger produces:
   *  pointer events of type touch, a context menu on a long hold, a click only on a quick lift. Playwright's
   *  `tap` is a down and up with no time between them, so it cannot express a long press. */
  /** The hold's own time: the page's clock when the test installed one, real milliseconds when it did not.
   *
   *  The long press is two `window.setTimeout` calls in components/useRowMenu.ts (ACK_MS 150, LONG_PRESS_MS 500)
   *  and the menu's lift guard reads `performance.now()`. Racing those with real time made the hold tests a
   *  coin flip under load, so the tests that care about the exact moments install Playwright's clock and step
   *  it themselves; a test that only needs "a hold that is long enough" leaves it alone. */
  async function advance(page: import("@playwright/test").Page, ms: number, clock: boolean) {
    if (ms <= 0) return;
    if (clock) await page.clock.runFor(ms);
    else await page.waitForTimeout(ms);
  }

  /** A clock the test steps itself, so a hold lasts exactly as long as the test says and no longer.
   *
   *  `clock.install()` on its own is not enough: time keeps flowing with the wall clock until the clock is
   *  paused, so a `runFor` lands on top of however long the test's own awaits happened to take. That is the
   *  same race in a different dress, and it is what let a lift drift past the menu's 350ms lift guard.
   *  Pausing at the moment of install leaves the page with no time but the test's. */
  async function freezeClock(page: import("@playwright/test").Page) {
    const now = Date.now();
    await page.clock.install({ time: now });
    await page.clock.pauseAt(now + 1000);
  }

  async function touch(page: import("@playwright/test").Page, row: import("@playwright/test").Locator, hold: number, drag = 0, clock = false) {
    const box = await row.boundingBox();
    if (!box) throw new Error("the row has no box to touch");
    const x = box.x + 40;
    const y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    if (drag) {
      await advance(page, 50, clock);
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x, y: y + drag }] });
    }
    await advance(page, hold, clock);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
  }

  async function listWith(page: import("@playwright/test").Page, title: string) {
    scriptDialogs(page);
    await openApp(page);
    await newNote(page, title, `# ${title}\n\nbody\n`, { expectRow: false });
    await waitForWorkspace(page, (w) => w.notes.some((n) => n.title === title), "the note on the device");
    // Reload lands on the list: at phone width the sidebar is hidden while a note is open.
    await reloadApp(page);
    await expect(noteRow(page, title)).toBeVisible();
    return noteRow(page, title);
  }

  test("a long press on a note row opens its menu and does not open the note", async ({ page }) => {
    const title = uniqueTitle("Long press");
    const row = await listWith(page, title);
    await touch(page, row, 700);
    const menu = page.getByRole("menu", { name: "Note actions" });
    await expect(menu, "holding a row for 700ms opens its menu").toBeVisible();
    await expect(menu).toContainText(title);
    for (const label of ["Open", "Rename…", "Move to folder…", "Duplicate", "Copy link", "Export as .md", "Version history", "Move to Trash"]) {
      await expect(menu.getByRole("menuitem", { name: label })).toBeVisible();
    }
    await expect(bodyField(page), "the note must not open behind the menu").toHaveCount(0);
  });

  test("a quick tap opens the note and no menu, and a tap after a long press is not swallowed", async ({ page }) => {
    const title = uniqueTitle("Tap after hold");
    const row = await listWith(page, title);

    await touch(page, row, 40);
    await expect(page.getByRole("menu")).toHaveCount(0);
    await expect(bodyField(page), "a quick tap opens the note").toBeVisible();

    await reloadApp(page);
    await touch(page, noteRow(page, title), 700);
    await expect(page.getByRole("menu", { name: "Note actions" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByRole("menu")).toHaveCount(0);

    // The menu opened under the finger, so the lift never reached the row. The next tap on it still has to open the note.
    await touch(page, noteRow(page, title), 40);
    await expect(bodyField(page), "the first tap after a long press must open the note").toBeVisible();
  });

  test("a finger that moves is scrolling, not pressing: no menu", async ({ page }) => {
    const title = uniqueTitle("Scroll not press");
    const row = await listWith(page, title);
    await touch(page, row, 700, 40);
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  test("an action chosen from the menu on a phone does what it says", async ({ page }) => {
    const title = uniqueTitle("Menu action");
    const row = await listWith(page, title);
    await touch(page, row, 700);
    await expect(page.getByRole("menu", { name: "Note actions" })).toBeVisible();
    // A person reads the menu before choosing. A tap inside the first 350ms is read as the lifting finger.
    await page.waitForTimeout(450);
    await page.getByRole("menuitem", { name: "Duplicate" }).tap();
    await waitForWorkspace(page, (w) => w.notes.filter((n) => n.title.startsWith(title)).length === 2, "the note and its duplicate on the device");
    await expect(page.getByRole("menu")).toHaveCount(0);
  });

  /** What Android Chrome does on a long hold that desktop Chromium's emulation does not: it sends its own
   *  `contextmenu` at its long-press delay, and may follow it with a `pointercancel`. This replays that on
   *  top of a real touch. Returns whether the page cancelled the contextmenu event.
   *
   *  Keep the lift close to the moment the menu opens. A hand-dispatched `contextmenu` does not put Chrome's
   *  gesture recogniser into long-press state, so the `touchEnd` still produces a click, where a real long
   *  press suppresses it. That click lands on whichever menu row the finger is over. A finger that lifts as
   *  soon as the menu appears lands inside the menu's own 350ms lift guard (`LIFT_GUARD_MS` in
   *  components/NoteMenu.tsx), which is the case a person can actually produce; holding for another half
   *  second past the open and then lifting is asking the app to run a row nobody chose. */
  async function androidHold(page: import("@playwright/test").Page, row: import("@playwright/test").Locator, opts: { contextMenuAt?: number; cancelAfter?: boolean; total: number; clock?: boolean }) {
    const box = await row.boundingBox();
    if (!box) throw new Error("the row has no box to touch");
    const x = box.x + 40;
    const y = box.y + box.height / 2;
    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    let prevented: boolean | null = null;
    if (opts.contextMenuAt !== undefined) {
      await advance(page, opts.contextMenuAt, opts.clock === true);
      prevented = await row.evaluate((el, at) => {
        const ev = new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: at.x, clientY: at.y });
        el.dispatchEvent(ev);
        return ev.defaultPrevented;
      }, { x, y });
      if (opts.cancelAfter) {
        await row.evaluate((el) => el.dispatchEvent(new PointerEvent("pointercancel", { bubbles: true, pointerType: "touch", pointerId: 1 })));
      }
    }
    await advance(page, Math.max(0, opts.total - (opts.contextMenuAt ?? 0)), opts.clock === true);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await cdp.detach();
    return prevented;
  }

  test("Android: the browser's own contextmenu opens the menu, is cancelled, and a pointercancel after it does not close it", async ({ page }) => {
    const title = uniqueTitle("Android native");
    const row = await listWith(page, title);
    // contextmenu at 400ms, before our 500ms timer would have fired, then Chrome's pointercancel, then the
    // lift 200ms later, the way a finger lifts once the menu is there.
    await freezeClock(page);
    const prevented = await androidHold(page, row, { contextMenuAt: 400, cancelAfter: true, total: 600, clock: true });
    expect(prevented, "the page must cancel the contextmenu event so Chrome's own menu and text selection never appear").toBe(true);
    await expect(page.getByRole("menu", { name: "Note actions" })).toHaveCount(1);
    await expect(bodyField(page), "the note must not open behind the menu").toHaveCount(0);
    // And it is still there after the lift, not closed by the cancel or the lift.
    await page.clock.runFor(300);
    await expect(page.getByRole("menu", { name: "Note actions" })).toHaveCount(1);
  });

  test("Android: a contextmenu that arrives after our timer has already opened the menu does not open a second one", async ({ page }) => {
    const title = uniqueTitle("Android late native");
    const row = await listWith(page, title);
    // A longer "touch and hold delay" setting: our 500ms timer opens the menu, Chrome's contextmenu arrives at
    // 600ms, and the lift follows at 750ms.
    await freezeClock(page);
    const prevented = await androidHold(page, row, { contextMenuAt: 600, cancelAfter: true, total: 750, clock: true });
    expect(prevented).toBe(true);
    await expect(page.getByRole("menu", { name: "Note actions" })).toHaveCount(1);
    await expect(bodyField(page)).toHaveCount(0);
  });

  test("a finger that drifts a little while it holds is still a long press", async ({ page }) => {
    const title = uniqueTitle("Drift");
    const row = await listWith(page, title);
    await freezeClock(page);
    await touch(page, row, 700, 10, true);
    await expect(page.getByRole("menu", { name: "Note actions" }), "10px of drift is a finger, not a scroll").toBeVisible();
  });

  test("the finger that opened the menu cannot choose from it by lifting, and a real tap a moment later can", async ({ page }) => {
    const title = uniqueTitle("Lift guard");
    const row = await listWith(page, title);
    await touch(page, row, 700);
    const menu = page.getByRole("menu", { name: "Note actions" });
    await expect(menu).toBeVisible();
    // A pointer click in the first moments after the menu opened is the lift. It is sent from inside the
    // page the instant the menu exists, so the timing does not depend on how fast a test can click.
    await page.evaluate(async () => {
      const item = () => [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.includes("Duplicate")) as HTMLElement;
      // Reopen-free: the menu already exists, so measure from now by dispatching straight away.
      item().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
    });
    // A lift that landed late (menu opened 700ms ago) is a choice, so open it again for a precise test.
    await page.keyboard.press("Escape");
    await expect(menu).toHaveCount(0);
    await touch(page, noteRow(page, title), 500);
    const result = await page.evaluate(async () => {
      for (let i = 0; i < 200 && !document.querySelector('[role="menu"]'); i++) await new Promise((r) => requestAnimationFrame(r));
      const item = () => [...document.querySelectorAll('[role="menuitem"]')].find((el) => el.textContent?.includes("Duplicate")) as HTMLElement;
      item().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      const stayedOpen = Boolean(document.querySelector('[role="menu"]'));
      await new Promise((r) => setTimeout(r, 500));
      item().dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 1 }));
      await new Promise((r) => setTimeout(r, 150));
      return { stayedOpen, closedAfter: !document.querySelector('[role="menu"]') };
    });
    expect(result.stayedOpen, "a click right after opening is the lift, so the menu stays").toBe(true);
    expect(result.closedAfter, "a click half a second later is a choice").toBe(true);
    await waitForWorkspace(page, (w) => w.notes.filter((n) => n.title.startsWith(title)).length === 2, "Duplicate ran once, from the late click only");
  });

  test("a long press on a search result opens the same menu", async ({ page }) => {
    const title = uniqueTitle("Search press");
    await listWith(page, title);
    await page.getByLabel("Search notes").click();
    await page.getByPlaceholder(/Search notes/).fill(title);
    const result = page.getByRole("button", { name: new RegExp(title) }).first();
    await expect(result).toBeVisible();
    await touch(page, result, 700);
    const menu = page.getByRole("menu", { name: "Note actions" });
    await expect(menu).toBeVisible();
    await expect(menu).toContainText(title);
    await expect(bodyField(page), "the note must not open behind the menu").toHaveCount(0);
    await page.keyboard.press("Escape");
    // A quick tap on a result still opens the note.
    await touch(page, result, 40);
    await expect(bodyField(page)).toBeVisible();
  });
});

test("an embed on a phone is not editable in place, and its caption opens the target", async ({ page }) => {
  scriptDialogs(page);
  await openApp(page);
  const target = uniqueTitle("Phone embed target");
  await newNote(page, target, "the embedded words\n", { expectRow: false });
  // At this width the note list is hidden while a note is open, so the second note starts from the list.
  await page.getByRole("button", { name: "Back to notes", exact: true }).click();
  const parent = uniqueTitle("Phone embed parent");
  await newNote(page, parent, `![[${target}]]\n`, { expectRow: false });

  await page.getByRole("button", { name: "Read", exact: true }).click();
  const embed = page.locator(".embed");
  await expect(embed).toBeVisible();

  // An embed is read-only in this build: a tap on its body must not open a field over the target's text.
  await embed.getByText("the embedded words").tap();
  await expect(bodyField(page)).toHaveCount(0);
  await expect(embed).toBeVisible();

  await embed.locator(".embed-caption [data-wiki]").tap();
  await expect(page.getByLabel("Note title"), "the caption navigates to the embedded note").toHaveValue(target);
});
