import { expect, test } from "@playwright/test";
import { newNote, openApp, openNote, readWorkspace, reloadApp, scriptDialogs, uniqueTitle, waitForWorkspace } from "./helpers";

/**
 * The two ways the last write can go wrong without the person noticing.
 *
 * 1. The write fails (a full phone, a browser blocking storage) and the app still looks saved. The
 *    banner and Retry exist for this; here the storage layer is made to fail for real, so what is
 *    asserted is the app's behaviour, not a mock's.
 * 2. The person types and leaves before the 250ms save debounce fires. The visibilitychange flush is
 *    the only thing that carries those last words, and a phone session ends exactly like that.
 */
test.describe("the last write", () => {
  test("a save that fails is never shown as saved, and Retry writes it once storage recovers", async ({ page }) => {
    // Fail every IndexedDB put while the flag is set. This is the real storage layer refusing, which
    // is what a full device or a storage-blocking private window does.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.put as (...args: unknown[]) => IDBRequest;
      IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: unknown[]) {
        if ((window as unknown as { __failWrites?: boolean }).__failWrites) {
          throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
        }
        return original.apply(this, args);
      } as typeof IDBObjectStore.prototype.put;
    });

    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");

    const title = uniqueTitle("Failing save");
    const first = `# ${title}\n\nwritten while storage worked\n`;
    const edited = `# ${title}\n\nwritten while storage was full\n`;
    await newNote(page, title, first);

    // The "Saved" label from the successful create is still on screen for a couple of seconds; wait
    // for it to go, so what the observer sees from here on is only about the write that will fail.
    await expect(page.getByText("Saved", { exact: true })).toHaveCount(0, { timeout: 5000 });

    // Watch for the word "Saved" from here on: it must never appear for a write that did not land.
    await page.evaluate(() => {
      const flag = window as unknown as { __savedSeen?: boolean };
      flag.__savedSeen = false;
      new MutationObserver(() => {
        if (document.body.innerText.includes("Saved")) flag.__savedSeen = true;
      }).observe(document.body, { subtree: true, childList: true, characterData: true });
    });

    await page.evaluate(() => {
      (window as unknown as { __failWrites?: boolean }).__failWrites = true;
    });

    const body = page.getByPlaceholder(/Start writing/);
    await body.fill(edited);

    // Next ships its own empty role="alert" announcer, so match the banner by its words.
    const banner = page.getByRole("alert").filter({ hasText: "Not saved" });
    await expect(banner, "a failed write must be on screen, not swallowed").toBeVisible();
    await expect(banner).toContainText("out of space");

    // The text is still in the editor: that is exactly why the banner has to be there.
    await expect(body).toHaveValue(edited);

    await page.waitForTimeout(1200);
    expect(
      await page.evaluate(() => (window as unknown as { __savedSeen?: boolean }).__savedSeen),
      "the app must never say Saved for a write that failed",
    ).toBe(false);
    expect(
      (await readWorkspace(page)).notes.find((n) => n.title === title)?.content,
      "the failed edit must not be on the device",
    ).toBe(first);

    // Storage recovers; Retry must write the text that is on screen.
    await page.evaluate(() => {
      (window as unknown as { __failWrites?: boolean }).__failWrites = false;
    });
    await banner.getByRole("button", { name: "Retry" }).click();
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.title === title && n.content === edited),
      "the retried edit on the device",
    );
    await expect(banner).toHaveCount(0);
    await expect(page.getByText("Saved", { exact: true })).toBeVisible();
  });

  test("an edit made just before the page is hidden is written without waiting for the debounce", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    const title = uniqueTitle("Hidden tab");
    const content = `# ${title}\n\nsaved normally\n`;
    await newNote(page, title, content);

    const edited = `${content}\nlast line typed before leaving\n`;
    const body = page.getByPlaceholder(/Start writing/);
    await body.fill(edited);

    // The save is debounced by 250ms; nothing has been written yet.
    expect(
      (await readWorkspace(page)).notes.find((n) => n.title === title)?.content,
      "the debounce must not have fired yet, or this test cannot tell the flush apart from it",
    ).toBe(content);

    // The person leaves: the page goes hidden, which is what the app listens for.
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { get: () => "hidden", configurable: true });
      document.dispatchEvent(new Event("visibilitychange"));
    });

    const started = Date.now();
    let written = false;
    while (Date.now() - started < 1500) {
      const note = (await readWorkspace(page)).notes.find((n) => n.title === title);
      if (note?.content === edited) {
        written = true;
        break;
      }
      await page.waitForTimeout(10);
    }
    const elapsed = Date.now() - started;
    expect(written, "leaving the page must write the edit that is on screen").toBe(true);
    // Before the 250ms debounce, so the flush is what carried it and not the timer.
    expect(elapsed, `the edit reached the device ${elapsed}ms after the page was hidden, which is late enough to be the debounce`).toBeLessThan(200);

    // Reload immediately, still before the debounce could have fired: what comes back was written by
    // the flush, and it is on the device, not only in memory.
    await reloadApp(page);
    const reopened = await openNote(page, title);
    await expect(reopened).toHaveValue(edited);
  });

  /**
   * A start whose read failed has nothing to write back.
   *
   * The app could not see what the store holds, so every note on this device is still there and unread.
   * Writing the empty workspace the failed start left in memory over that store is how a storage
   * hiccup becomes "his notes are gone", and Retry is the button a person taps right after seeing the
   * banner. The notes below are the ones that were there before the failed load: they must all still be
   * on the device afterwards, whatever the person does on the broken screen.
   */
  test("a start whose read failed writes nothing over the notes still on the device", async ({ page }) => {
    scriptDialogs(page);
    await openApp(page);
    await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");
    const title = uniqueTitle("Read failed");
    const content = `# ${title}\n\nwritten while storage worked\n`;
    await newNote(page, title, content);
    const before = await readWorkspace(page);
    expect(before.notes.some((note) => note.title === title), "the note has to be on the device before the failed load").toBe(true);

    // Every read of the workspace throws while this marker is set, which is what a browser refusing
    // storage looks like from inside the app. The marker lives in sessionStorage so it survives the
    // reload and can be cleared from the test the moment the failed start is on screen: from then on
    // the store is readable again, and every read below is the real one.
    await page.addInitScript(() => {
      const original = IDBObjectStore.prototype.get as (...args: unknown[]) => IDBRequest;
      IDBObjectStore.prototype.get = function (this: IDBObjectStore, ...args: unknown[]) {
        if (this.transaction?.db?.name === "mindcraft" && sessionStorage.getItem("e2e:fail-reads") === "1") {
          throw new DOMException("The database is being read while it is unavailable.", "InvalidStateError");
        }
        return original.apply(this, args);
      } as typeof IDBObjectStore.prototype.get;
    });
    await page.evaluate(() => sessionStorage.setItem("e2e:fail-reads", "1"));
    await page.reload();
    await expect(page.getByRole("button", { name: "New note", exact: true })).toBeVisible();

    const problem = page.getByRole("alert").filter({ hasText: "Storage problem" });
    await expect(problem, "a failed start has to be on screen, not swallowed").toBeVisible();
    await page.evaluate(() => sessionStorage.removeItem("e2e:fail-reads"));

    // Retry is the obvious thing to tap, and there is nothing to retry: the change it would write is
    // the empty workspace the failed start left in memory, over a store it never managed to read.
    await problem.getByRole("button", { name: "Retry" }).click();
    await page.waitForTimeout(1500);
    const after = await readWorkspace(page);
    expect(
      after.notes.map((note) => note.id).sort(),
      "a store the app could not read must come out of a failed start exactly as it went in",
    ).toEqual(before.notes.map((note) => note.id).sort());
    expect(
      after.notes.find((note) => note.title === title)?.content,
      "the note that was on the device must still be there",
    ).toBe(content);

    // And the person is told, rather than being left with a banner that cleared itself.
    await expect(
      page.getByRole("alert").filter({ hasText: "Not saved" }),
      "a refused write on a failed start has to say so",
    ).toBeVisible();

    // A note started on this screen is not opened at all: it could not be saved, and a note that
    // vanishes on the next reload is worse than one that was never started.
    await page.getByRole("button", { name: "New note", exact: true }).click();
    await expect(page.getByLabel("Note title"), "a note that cannot reach the device must not be opened").toHaveCount(0);

    // The store is readable again, so a reload proves the notes were never replaced by the seed.
    await page.reload();
    const reopened = await openNote(page, title);
    await expect(reopened).toHaveValue(content);
  });
});
