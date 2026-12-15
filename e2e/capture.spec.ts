import { expect, test } from "@playwright/test";
import { bodyField, noteRow, readWorkspace, waitForReady, waitForWorkspace } from "./helpers";

/**
 * Intake: what happens when another app shares something into MindCraft, and when a launcher shortcut opens
 * it. Both arrive as the query string the manifest promises (public/manifest.webmanifest), so this file
 * drives the real URL a share sheet would open and then reads the device to see what was actually saved.
 *
 * The app is a static export, so there is no server to receive a POST: the share is a GET on the app's own
 * URL. A reload, a bookmark or a back button must not make the note again, which is why the address bar is
 * checked as well as the store.
 */
const SHARE = "/?title=From+the+browser&text=Read+this+later&url=https%3A%2F%2Fexample.com%2Fa";

test.describe("sharing into the app", () => {
  test("a share becomes one note carrying the text and the link, and a reload does not make a second", async ({ page }) => {
    await page.goto(SHARE);
    // Readiness is the app shell, not a button: the intake opens the note, and the empty state's "New note"
    // control goes with it, so waiting for that control waits for something the feature itself removes.
    await waitForReady(page);
    await waitForWorkspace(
      page,
      (w) => w.notes.filter((n) => n.title === "From the browser").length === 1,
      "the shared note on the device",
    );

    const stored = (await readWorkspace(page)).notes.filter((n) => n.title === "From the browser");
    expect(stored).toHaveLength(1);
    expect(stored[0].content).toContain("Read this later");
    expect(stored[0].content).toContain("https://example.com/a");
    // The note opens, because the app it was shared from is gone and the person should see where it landed.
    // The row's accessible name carries the snippet under the title, so it is matched from the start.
    await expect(page.getByRole("button", { name: /^From the browser/ })).toBeVisible();

    expect(page.url()).not.toContain("title=");
    expect(page.url()).not.toContain("action=");

    await page.reload();
    await waitForReady(page);
    await waitForWorkspace(
      page,
      (w) => w.notes.filter((n) => n.title === "From the browser").length === 1,
      "the shared note still the only one after a reload",
    );
  });

  test("a share with no title is named after its first line", async ({ page }) => {
    await page.goto("/?text=Groceries+for+Friday%0Amilk%0Aeggs");
    await expect(noteRow(page, "Groceries for Friday")).toBeVisible();
    await waitForWorkspace(
      page,
      (w) => w.notes.some((n) => n.title === "Groceries for Friday" && n.content.includes("milk")),
      "the note named from its first line",
    );
  });

  test("the new-note shortcut opens a note", async ({ page }) => {
    await page.goto("/?action=new");
    await waitForWorkspace(page, (w) => w.notes.some((n) => n.title.startsWith("Untitled")), "the new note");
    await expect(page.getByRole("button", { name: /^Untitled/ })).toBeVisible();
  });

  test("the search shortcut opens the palette, which is where search lives", async ({ page }) => {
    await page.goto("/?action=search");
    await expect(page.getByRole("dialog", { name: "Command palette" })).toBeVisible();
  });

  test("the app's own parameters are not mistaken for a share", async ({ page }) => {
    await page.goto("/?debug=1");
    await waitForReady(page);
    // Nothing was created: the starter notes are the only notes, and no note carries a name from the query.
    const notes = (await readWorkspace(page)).notes;
    expect(notes.every((n) => !n.title.includes("debug"))).toBe(true);
    await expect(page.getByRole("dialog", { name: "Command palette" })).toHaveCount(0);
  });
});

test("a share that cannot be written keeps its URL, and a reload after storage recovers makes exactly one note", async ({ page }) => {
  // The real storage layer refusing, the way a full device or a private window does: every put throws while
  // the flag is set, so the note the share would create cannot reach the device.
  await page.addInitScript(() => {
    const original = IDBObjectStore.prototype.put as (...args: unknown[]) => IDBRequest;
    IDBObjectStore.prototype.put = function (this: IDBObjectStore, ...args: unknown[]) {
      if (window.localStorage.getItem("test:failWrites") === "1") {
        throw new DOMException("The quota has been exceeded.", "QuotaExceededError");
      }
      return original.apply(this, args);
    } as typeof IDBObjectStore.prototype.put;
  });

  await page.goto("/");
  await waitForReady(page);
  await page.evaluate(() => window.localStorage.setItem("test:failWrites", "1"));

  await page.goto(SHARE);
  await waitForReady(page);
  await expect(page, "the share is still in the address bar, so it can be tried again").toHaveURL(/title=/);
  expect(
    (await readWorkspace(page)).notes.filter((n) => n.title === "From the browser"),
    "nothing reached the device",
  ).toHaveLength(0);

  await page.evaluate(() => window.localStorage.setItem("test:failWrites", "0"));
  await page.reload();
  await waitForWorkspace(
    page,
    (w) => w.notes.filter((n) => n.title === "From the browser").length === 1,
    "the share that survived a failed write, on the retry",
  );
  expect(page.url(), "and the parameters are gone once the note exists").not.toContain("title=");
});

test("sharing the same page twice opens the note it is already in, and makes no second", async ({ page }) => {
  await page.goto(SHARE);
  await waitForReady(page);
  await waitForWorkspace(
    page,
    (w) => w.notes.filter((n) => n.title === "From the browser").length === 1,
    "the first share on the device",
  );
  const first = (await readWorkspace(page)).notes.find((n) => n.title === "From the browser")!;

  await page.goto(SHARE);
  await waitForReady(page);
  await waitForWorkspace(
    page,
    // A second note would be titled "From the browser 2", so the count is by prefix.
    (w) => w.notes.filter((n) => n.title.startsWith("From the browser")).length === 1,
    "still one note after the same share arrives again",
  );
  expect((await readWorkspace(page)).notes.filter((n) => n.title === "From the browser")[0].id).toBe(first.id);
  await expect(page, "and the parameters are gone, as on a first share").not.toHaveURL(/title=/);
  await expect(page.getByText("Opened the note this was already saved in.")).toBeVisible();
});

test("sharing the same page again after the note was edited makes a second note", async ({ page }) => {
  await page.goto(SHARE);
  await waitForReady(page);
  await waitForWorkspace(
    page,
    (w) => w.notes.filter((n) => n.title === "From the browser").length === 1,
    "the first share on the device",
  );
  const first = (await readWorkspace(page)).notes.find((n) => n.title === "From the browser")!;

  // The note no longer holds what the share carries, so this is not the same thing said twice. The edit is
  // made through the editor, the way a person makes it, because a write straight to the store is put back by
  // the app's own mirror when the page leaves.
  await page.getByRole("button", { name: /^From the browser/ }).first().click();
  const edited = `${first.content}\n\nmy own addition\n`;
  await bodyField(page).fill(edited);
  await waitForWorkspace(
    page,
    (w) => (w.notes.find((n) => n.id === first.id)?.content ?? "") === edited,
    "the edit on the device",
  );

  await page.goto(SHARE);
  await waitForReady(page);
  await waitForWorkspace(
    page,
    // The second note is titled "From the browser 2": a title is made unique when a note is created.
    (w) => w.notes.filter((n) => n.title.startsWith("From the browser")).length === 2,
    "a second note, because the first no longer matches the share",
  );
});
