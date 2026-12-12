import { expect, type Locator, type Page, test } from "@playwright/test";
import { readFile } from "node:fs/promises";

/** Whether an element's own text runs right-to-left, read off the rendered line: the first character sits to
 *  the right of the last one. It cannot be read from the computed style, because a block that resolves its own
 *  direction (`unicode-bidi: plaintext`) keeps the container's `direction` value and reorders the line instead -
 *  the text is right and the property says nothing about it. */
export async function runsRightToLeft(locator: Locator): Promise<boolean> {
  return locator.evaluate((el) => {
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    const text = walker.nextNode() as Text | null;
    if (!text || text.length < 2) return false;
    const range = document.createRange();
    range.setStart(text, 0);
    range.setEnd(text, 1);
    const first = range.getBoundingClientRect();
    range.setStart(text, text.length - 1);
    range.setEnd(text, text.length);
    const last = range.getBoundingClientRect();
    return first.left > last.left;
  });
}

/** A note exactly as the app stores it. `deletedAt` only exists on builds that have a trash. */
export type StoredNote = {
  id: string;
  title: string;
  folder: string;
  content: string;
  created: number;
  updated: number;
  deletedAt?: number;
};

export type StoredWorkspace = { notes: StoredNote[]; folders: string[] };

export type BackupJson = {
  app: string;
  version: number;
  exported: string;
  notes: StoredNote[];
  folders: string[];
  files: { id: string; name: string; type: string; data: string }[];
  /** Version 4 and later. A version 1-3 file has no preferences in it. */
  settings?: { theme?: string; [field: string]: unknown };
};

const DB_NAME = "mindcraft";

/**
 * The workspace as it is on the device, read straight out of IndexedDB.
 *
 * The page is evidence of what the app *thinks* it saved; this is evidence of what it actually saved.
 * Every flow that claims data survived ends here, because the defect this suite exists to catch is a
 * note that looks saved and is not: on screen, gone from the database.
 *
 * The upgrade handler mirrors the app's own schema so that reading here can never leave behind a
 * database the app cannot open.
 */
/** Where a test's evidence goes: Playwright's own output directory for the test, which it creates and which CI
 *  uploads with the report. It used to be /downloads, a path that exists on the machine the test was written on
 *  and nowhere else, so every spec that saved a screenshot there failed on a runner with ENOENT before it ever
 *  reached its assertion. The evidence is the same; it now lands where the runner can keep it. */
export function evidence(name: string): string {
  return test.info().outputPath(name);
}

export async function readWorkspace(page: Page): Promise<StoredWorkspace> {
  return page.evaluate(async (dbName: string): Promise<StoredWorkspace> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onupgradeneeded = () => {
        const opened = request.result;
        if (!opened.objectStoreNames.contains("docs")) opened.createObjectStore("docs", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    /** One document, in a transaction of its own: an IndexedDB transaction commits as soon as it is idle,
     *  so a second read on the same one can find it already finished. */
    const read = (key: string) =>
      new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction("docs", "readonly");
        const get = tx.objectStore("docs").get(key);
        get.onsuccess = () => resolve((get.result as { value?: unknown } | undefined)?.value);
        get.onerror = () => reject(get.error);
      });
    try {
      // The notebook a build with spaces writes is the open space's own record; the `workspace` key is only
      // the mirror an older build reads, written ten seconds behind the save. The space is the one the
      // pointer names, and the first live one when there is no pointer - the same rule the app opens on.
      const index = (await read("spaces")) as { spaces?: { id: string; deletedAt?: number }[] } | null;
      const live = (index?.spaces ?? []).filter((space) => space.deletedAt === undefined);
      let value: StoredWorkspace | undefined;
      if (live.length > 0) {
        const prefs = (await read("prefs")) as { currentSpaceId?: string } | null;
        const space = live.find((candidate) => candidate.id === prefs?.currentSpaceId) ?? live[0];
        value = (await read(`workspace:${space.id}`)) as StoredWorkspace | undefined;
      }
      // No index yet: a device the app has not started on, where the old key is all there is.
      if (!value) value = (await read("workspace")) as StoredWorkspace | undefined;
      return value ?? { notes: [], folders: [] };
    } finally {
      db.close();
    }
  }, DB_NAME);
}

/**
 * The docs-store key holding the notebook the app opens on: the open space's own record, or the legacy
 * `workspace` key on a device the app has never started on. The same rule `readWorkspace` and the app use.
 *
 * A fixture has to be written here, not to `workspace`: since spaces, an unmarked `workspace` record that
 * differs from the space's own is a second copy from an older build, and the app refuses to open either
 * ("This device holds two different copies of your notebook") instead of showing the note.
 */
export async function workspaceRecordKey(page: Page): Promise<string> {
  return page.evaluate(async (dbName: string) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onupgradeneeded = () => {
        const opened = request.result;
        if (!opened.objectStoreNames.contains("docs")) opened.createObjectStore("docs", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const read = (key: string) =>
      new Promise<unknown>((resolve, reject) => {
        const tx = db.transaction("docs", "readonly");
        const get = tx.objectStore("docs").get(key);
        get.onsuccess = () => resolve((get.result as { value?: unknown } | undefined)?.value);
        get.onerror = () => reject(get.error);
      });
    try {
      const index = (await read("spaces")) as { spaces?: { id: string; deletedAt?: number }[] } | null;
      const live = (index?.spaces ?? []).filter((space) => space.deletedAt === undefined);
      if (live.length === 0) return "workspace";
      const prefs = (await read("prefs")) as { currentSpaceId?: string } | null;
      const space = live.find((candidate) => candidate.id === prefs?.currentSpaceId) ?? live[0];
      return `workspace:${space.id}`;
    } finally {
      db.close();
    }
  }, DB_NAME);
}

/** The workspace reduced to what a poll needs: each note's title, how long its content is, and the first
 *  few characters of it.
 *
 *  Reading a 2 MB note back out of the page on every poll costs more than the import being waited for,
 *  and the claim in those places is about the title and the size, not the body. The reduction happens
 *  inside the page, so only a few hundred bytes cross back per poll. */
export async function readWorkspaceSummary(
  page: Page,
): Promise<{ title: string; contentLength: number; head: string }[]> {
  return page.evaluate(async (dbName: string) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(dbName);
      request.onupgradeneeded = () => {
        const opened = request.result;
        if (!opened.objectStoreNames.contains("docs")) opened.createObjectStore("docs", { keyPath: "key" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      return await new Promise<{ title: string; contentLength: number; head: string }[]>((resolve, reject) => {
        const tx = db.transaction("docs", "readonly");
        const get = tx.objectStore("docs").get("workspace");
        get.onsuccess = () => {
          const value = (get.result as { value?: StoredWorkspace } | undefined)?.value;
          resolve(
            (value?.notes ?? []).map((note) => ({
              title: note.title,
              contentLength: note.content.length,
              head: note.content.slice(0, 200),
            })),
          );
        };
        get.onerror = () => reject(get.error);
      });
    } finally {
      db.close();
    }
  }, DB_NAME);
}

/** Waits until the workspace committed to the device satisfies `predicate`.
 *
 *  The app debounces its writes by 250ms, so a change made in the UI is not on the device the instant
 *  the click returns. Polling the database is also stricter than waiting for the "Saved" label: the
 *  label is the app's own claim, the database is the fact. */
export async function waitForWorkspace(
  page: Page,
  predicate: (workspace: StoredWorkspace) => boolean,
  description: string,
  timeout = 10_000,
): Promise<void> {
  await expect
    .poll(async () => predicate(await readWorkspace(page)), {
      message: `expected the device to hold: ${description}`,
      timeout,
    })
    .toBe(true);
}

export type DialogLog = {
  /** Every dialog message the page raised, in order. */
  messages: string[];
  /** Answers for the next dialogs, in order. Anything unplanned is accepted. */
  plan: (...accepts: boolean[]) => void;
};

/**
 * Answers browser dialogs so a test never hangs on one, and records what was asked.
 *
 * The app confirms destructive actions with window.confirm, so the questions themselves are part of
 * the behaviour under test: a purge guarded by two questions must be tested by answering them
 * separately.
 */
const scriptedPages = new WeakSet<Page>();
const setupTitles = new WeakMap<Page, string>();

export function scriptDialogs(page: Page): DialogLog {
  scriptedPages.add(page);
  const messages: string[] = [];
  const queue: boolean[] = [];
  page.on("dialog", async (dialog) => {
    const setupTitle = setupTitles.get(page);
    if (setupTitle !== undefined && dialog.type() === "prompt") {
      setupTitles.delete(page);
      await dialog.accept(setupTitle);
      return;
    }
    messages.push(dialog.message());
    const planned = queue.shift();
    const accept = planned === undefined ? true : planned;
    try {
      await (accept ? dialog.accept() : dialog.dismiss());
    } catch {
      // the page navigated away while the dialog was open; there is nothing left to answer
    }
  });
  return {
    messages,
    plan: (...accepts: boolean[]) => {
      queue.push(...accepts);
    },
  };
}

/** Waits for at least `atLeast` dialogs, so a confirm is never raced. */
export async function waitForDialogs(dialogs: DialogLog, atLeast: number): Promise<void> {
  await expect
    .poll(() => dialogs.messages.length, { message: "expected the app to ask its question", timeout: 10_000 })
    .toBeGreaterThanOrEqual(atLeast);
}

/**
 * The readiness anchor: the app is up, and its first read from IndexedDB has finished.
 *
 * That is a property of the app, not of any one control. Until the read finishes (and the preferences and
 * the migrations that follow it are applied) the app renders a single empty root element, so the app shell
 * appearing at all IS the proof the read finished. The shell is `main`: every layout renders it, on the
 * desktop split view and on the phone, whether or not a note is open, and it is not a control whose name a
 * redesign can change. Waiting on a button instead made "ready" mean "this button exists", which is why
 * the redesign that moved the + control broke every spec that opened the app.
 */
export async function waitForReady(page: Page): Promise<void> {
  await expect(page.getByRole("main", { includeHidden: true })).toBeAttached();
}

/** The note body's field, whichever surface is writing it.
 *
 *  Two surfaces can hold the whole note: the block editor's Source textarea, which is what a visitor gets, and
 *  the CodeMirror surface behind `?editor=codemirror`. A spec that is about the note rather than about one
 *  block asks for this, so the same test can run on either. A selector rather than a locator so a test that
 *  dispatches a real event can find the element itself. */
export const BODY_FIELD = 'textarea[placeholder^="Start writing"], [contenteditable="true"][aria-label="Note body"]';

export function bodyField(page: Page): Locator {
  return page.locator(BODY_FIELD).first();
}

/** What the body currently says, on either surface. */
export async function bodyText(page: Page): Promise<string> {
  const body = bodyField(page);
  const tag = await body.evaluate((el) => el.tagName);
  return tag === "TEXTAREA" ? body.inputValue() : (await body.innerText());
}

/** Replaces the body's whole text on either surface. A textarea takes a fill; a contenteditable surface takes
 *  select-all and one insert, which is also what a person pressing keys does. */
export async function fillBody(page: Page, text: string): Promise<void> {
  const body = bodyField(page);
  const tag = await body.evaluate((el) => el.tagName);
  if (tag === "TEXTAREA") {
    await body.fill(text);
    return;
  }
  await body.click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  if (text) await page.keyboard.insertText(text);
}

/** Waits for the body to read something, on whichever surface is writing the note. A contenteditable has no
 *  value to assert on, so the assertion polls the text the way bodyText reads it. */
export async function expectBodyText(page: Page, matcher: string | RegExp): Promise<void> {
  await expect.poll(async () => bodyText(page), { message: `the note body to match ${matcher}` }).toMatch(matcher);
}

/** Puts the caret in the note body by character offset, the way a person moves it.
 *
 *  A contenteditable has no setSelectionRange, so the caret is walked there with the keyboard: Home, then the
 *  arrow key as many times as the offset. `selectChars` then selects that many characters to the right, which
 *  is what a toolbar command needs to have something to act on. */
export async function caretTo(page: Page, offset: number, selectChars = 0): Promise<void> {
  const body = bodyField(page);
  await body.click();
  await page.keyboard.press("ControlOrMeta+Home");
  for (let i = 0; i < offset; i += 1) await page.keyboard.press("ArrowRight");
  for (let i = 0; i < selectChars; i += 1) await page.keyboard.press("Shift+ArrowRight");
}

/** The caret at the very end of the note, which is where someone writing at the bottom already is. */
export async function caretToEnd(page: Page): Promise<void> {
  const body = bodyField(page);
  await body.click();
  await page.keyboard.press("ControlOrMeta+End");
}

/** Waits for the body to carry these words, ignoring how the surface lays lines out. A contenteditable
 *  renders a blank line as an empty line box, so its innerText can hold one more newline than the stored
 *  markdown; a spec about what the note says rather than where its lines break asks for this. */
export async function expectBodyWords(page: Page, words: string): Promise<void> {
  // The words, not the punctuation: live preview hides a heading's "#" unless the caret is on that line,
  // so the same note reads with and without it depending on where the person is typing.
  const clean = (text: string) => text.replace(/^#{1,6}\s+/gm, "").replace(/\s+/g, " ").trim();
  const wanted = clean(words);
  await expect
    .poll(async () => clean(await bodyText(page)), { message: `the note body to carry "${wanted}"` })
    .toContain(wanted);
}

/** Picks one of the three surfaces the way a person does: the note's own bar. The primary button switches
 *  between reading and writing and is named for the surface it switches to; Source is the third surface and
 *  it lives in the more menu, named the same way. */
export async function setMode(page: Page, mode: "live" | "edit" | "read"): Promise<void> {
  const primary = page.getByRole("button", { name: /^(Read|Edit)$/ }).first();
  const inRead = async () => ((await primary.textContent()) ?? "").trim() === "Edit";
  if (mode === "read") {
    if (!(await inRead())) await primary.click();
    return;
  }
  if (await inRead()) await primary.click();
  await openEditorMenu(page);
  const toSource = page.getByRole("button", { name: "Source", exact: true });
  const toLive = page.getByRole("button", { name: "Live preview", exact: true });
  if (mode === "edit" && (await toSource.count())) await toSource.click();
  else if (mode === "live" && (await toLive.count())) await toLive.click();
  else await page.getByRole("button", { name: "More actions", exact: true }).click();
}

export async function openApp(page: Page): Promise<void> {
  await page.goto("/");
  await waitForReady(page);
}

export async function reloadApp(page: Page): Promise<void> {
  await page.reload();
  await waitForReady(page);
}

/** The list's + control. It opens a menu now; the note itself is one item inside it. */
/** Answer the app's own confirmation dialog by its button label. Native window.confirm is gone from the
 *  flows that use this, so a spec that only clicks the action would wait forever on a question it never saw. */
export async function answerConfirm(page: Page, label = "Continue"): Promise<void> {
  const dialog = page.getByRole("dialog").last();
  await expect(dialog).toBeVisible();
  await dialog.getByRole("button", { name: label, exact: true }).click();
}

export function newNoteButton(page: Page): Locator {
  return page.getByRole("button", { name: "New", exact: true });
}

/**
 * Starts a new note through the control a person uses: the list's +, then "New note" in the menu it opens.
 *
 * The redesign put the note, folder, template and import actions behind one + instead of giving each its
 * own button. The path through the UI changed; what the person does did not.
 */
export async function createNote(page: Page): Promise<void> {
  await newNoteButton(page).click();
  await page.getByRole("menuitem", { name: "New note", exact: true }).click();
}

/**
 * Moves to a section of the app.
 *
 * The redesign removed the navigation landmark this used to reach through: there is no nav element any
 * more. The sections now live in three places, and this maps a section name to the control that opens it so
 * a spec asks for a place rather than for a button's exact label.
 *  - the list's segmented control: Notes, Bookmarks
 *  - the round buttons beside it: AI, Graph
 *  - the list's footer: Settings (the More tab) and Trash (n)
 *  - the search field, which is in the list rather than behind a section of its own
 */
export async function goToSection(page: Page, label: string): Promise<void> {
  const list = page.locator("aside");
  if (!(await list.isVisible())) {
    await page.getByRole("button", { name: "Back to notes", exact: true }).click();
  }
  switch (label.trim().toLowerCase()) {
    case "notes":
      await list.getByRole("button", { name: "Notes", exact: true }).click();
      return;
    case "bookmarks":
      await list.getByRole("button", { name: "Bookmarks", exact: true }).click();
      return;
    case "favourites":
      await list.getByRole("button", { name: "Favourites", exact: true }).click();
      return;
    case "graph":
      await list.getByRole("button", { name: "Graph", exact: true }).click();
      return;
    case "ai":
      await list.getByRole("button", { name: "AI", exact: true }).click();
      return;
    case "more":
    case "settings":
      await list.getByRole("button", { name: "Settings", exact: true }).click();
      return;
    case "search":
      await list.getByLabel("Search notes").click();
      return;
    case "trash":
      await list.getByRole("button", { name: /^Trash \(/ }).click();
      return;
    default:
      throw new Error(`goToSection: this app has no "${label}" section`);
  }
}

export function noteRow(page: Page, title: string): Locator {
  return page.locator("aside button").filter({ has: page.locator(":scope > span:first-child").filter({ hasText: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) }) });
}

/**
 * Prepares a named note using the existing list Rename action. Setup only, not the new-note title flow.
 *
 * `expectRow: false` is for the phone layout, where the sidebar (and so the note list) is hidden while
 * a note is open: there is no row to see until the editor is closed.
 */
export async function newNote(
  page: Page,
  title: string,
  content: string,
  options: { expectRow?: boolean } = {},
): Promise<void> {
  if (!(await newNoteButton(page).isVisible())) await page.getByRole("button", { name: "Back to notes", exact: true }).click();
  await createNote(page);
  // SETUP ONLY. Clear the generated H1, explicitly Rename, then enter fixture text.
  // This preserves fixtures whose first heading intentionally differs from their name.
  // The direct new-note naming regression does not use this helper.
  // A note's text is seeded in Source, where one textarea is the whole note: in Live the textarea is the
  // caret's block, so a fill would replace that block and not the note. The note is left in Source, so a spec
  // that fills or reads the whole body afterwards is looking at the note and not at one block.
  // e2e/live-preview.spec.ts is the spec that drives Live, and each of its tests says so.
  await setMode(page, "edit");
  await fillBody(page, "");
  await waitForWorkspace(page, (w) => w.notes.some((n) => n.content === ""), "empty fixture before explicit Rename");
  const stored = (await readWorkspace(page)).notes.find((n) => n.content === "")!;
  await page.getByRole("button", { name: "Back to notes", exact: true }).click();
  if (stored.title !== title) {
    if (scriptedPages.has(page)) setupTitles.set(page, title);
    else page.once("dialog", (dialog) => void dialog.accept(title));
    await noteRow(page, stored.title).click({ button: "right" });
    await page.getByRole("menuitem", { name: "Rename…", exact: true }).click();
  }
  if (options.expectRow !== false) await expect(noteRow(page, title)).toBeVisible();
  await noteRow(page, title).click();
  await fillBody(page, content);
  await waitForWorkspace(page, (workspace) => workspace.notes.some((note) => note.title === title && note.content === content), `fixture "${title}" with its exact body`);

}

/** Puts one note straight on the device and reloads, so the app reads it as one of its own.
 *
 *  SETUP ONLY, for fixtures whose body is too big to type. What those specs measure is what the app does
 *  when it opens the note; filling a few thousand lines through the textarea measures the textarea, and
 *  on a slow machine it can outlast the whole test before the thing being measured has started. */
export async function seedNote(page: Page, title: string, content: string): Promise<void> {
  await openApp(page);
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the initial seed write before adding the fixture");
  const recordKey = await workspaceRecordKey(page);
  // A seed can be replaced by the app's own write: the app saves its workspace on a debounce, and a write
  // that was in flight when the fixture landed puts back a workspace without it. That is a race in the
  // setup, not a fact about the app, so the seed is put again rather than failing a test that has not
  // measured anything yet. Each attempt re-reads the count, because a replaced seed can leave the count
  // where it started.
  for (let attempt = 1; attempt <= 3; attempt++) {
  // How many notes the device held before this one. The wait below is on the count, not on the title: two
  // specs in the same worker share a device, and a title check reads as "the seed did not land" when the
  // note is there but the app has not re-read it yet under the name the test spelled.
  const before = (await readWorkspace(page)).notes.length;
  await page.evaluate(
    async ({ dbName, recordKey, title, content }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName);
        request.onupgradeneeded = () => {
          const opened = request.result;
          if (!opened.objectStoreNames.contains("docs")) opened.createObjectStore("docs", { keyPath: "key" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        const workspace = await new Promise<StoredWorkspace>((resolve, reject) => {
          const tx = db.transaction("docs", "readonly");
          const get = tx.objectStore("docs").get(recordKey);
          get.onsuccess = () => {
            const value = (get.result as { value?: StoredWorkspace } | undefined)?.value;
            resolve(value ?? { notes: [], folders: [] });
          };
          get.onerror = () => reject(get.error);
        });
        const now = Date.now();
        workspace.notes.push({
          id: `seed${now}`,
          title,
          folder: workspace.notes[0]?.folder ?? "",
          content,
          created: now,
          updated: now,
        });
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction("docs", "readwrite");
          tx.objectStore("docs").put({ key: recordKey, value: workspace });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { dbName: DB_NAME, recordKey, title, content },
  );
  await reloadApp(page);
  // The row, not the store: a seeded note that the app did not read back is not seeded. It is waited for in
  // the store rather than on screen because the list is virtualised - on a short window the last of twenty
  // rows is not drawn at all, and a row that is off-screen is not a note that failed to save.
  // A reload of a notebook this size boots slower than the default poll: this is setup, not the thing measured.
  const landed = await waitForWorkspace(page, (workspace) => workspace.notes.length >= before + 1, `the seeded note "${title}"`, 30_000)
    .then(() => true, () => false);
  if (landed) return;
  }
  throw new Error(`the seeded note "${title}" never landed: the app's own write kept replacing it`);
}

/** The AI settings record, written the way the app writes it: the `ai` document in the docs store. */
export async function seedAIConfig(page: Page, config: Record<string, unknown>): Promise<void> {
  await page.evaluate(
    async ({ dbName, config }) => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open(dbName);
        request.onupgradeneeded = () => {
          const opened = request.result;
          if (!opened.objectStoreNames.contains("docs")) opened.createObjectStore("docs", { keyPath: "key" });
        };
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      try {
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction("docs", "readwrite");
          tx.objectStore("docs").put({ key: "ai", value: config });
          tx.oncomplete = () => resolve();
          tx.onerror = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    },
    { dbName: DB_NAME, config },
  );
}

export async function openNote(page: Page, title: string): Promise<Locator> {
  await noteRow(page, title).first().click();
  await setMode(page, "edit");
  const body = bodyField(page);
  await expect(body).toBeVisible();
  return body;
}

/** The editor's ⋯ menu, where delete and download live. */
export async function openEditorMenu(page: Page): Promise<void> {
  await page.getByRole("button", { name: "More actions", exact: true }).click();
}

/** Exports from the More tab and returns the file the browser actually wrote. */
export async function exportBackup(page: Page): Promise<{ path: string; filename: string; backup: BackupJson }> {
  await goToSection(page, "More");
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Export backup (.json)" }).click(),
  ]);
  const path = await download.path();
  expect(path, "the export must produce a file, not just a click").toBeTruthy();
  const filename = download.suggestedFilename();
  expect(filename).toMatch(/^mindcraft-backup-\d{4}-\d{2}-\d{2}\.json$/);
  const backup = JSON.parse(await readFile(path as string, "utf8")) as BackupJson;
  return { path: path as string, filename, backup };
}

/** Imports a file through the More tab's file picker and returns the report the app showed. */
export async function importBackup(page: Page, dialogs: DialogLog, filePath: string): Promise<string> {
  await goToSection(page, "More");
  const before = dialogs.messages.length;
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Import backup or .md file" }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles(filePath);
  await expect
    .poll(() => dialogs.messages.length, { message: "the import must finish with its report", timeout: 20_000 })
    .toBeGreaterThan(before);
  return dialogs.messages[dialogs.messages.length - 1];
}

let sequence = 0;

/** A title unique to this run, so a leftover note from another test can never satisfy an assertion. */
export function uniqueTitle(prefix: string): string {
  sequence += 1;
  return `${prefix} ${Date.now().toString(36)}-${sequence}`;
}

/** An attachment as the device holds it. `bytes` is base64 so two devices can be compared exactly. */
export type StoredFile = { id: string; name: string; type: string; size: number; bytes: string };

/**
 * The attachment bytes as they are on the device, from their own IndexedDB database
 * (`mindcraft-files`). A note only ever stores `attach:<id>`; the bytes are a separate store, and a
 * backup that loses them leaves a note full of broken references.
 */
export async function readStoredFiles(page: Page): Promise<StoredFile[]> {
  return page.evaluate(async (): Promise<StoredFile[]> => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft-files", 1);
      request.onupgradeneeded = () => {
        const opened = request.result;
        if (!opened.objectStoreNames.contains("files")) opened.createObjectStore("files", { keyPath: "id" });
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    try {
      const rows = await new Promise<{ id: string; name: string; type: string; size: number; blob: Blob }[]>((resolve, reject) => {
        const tx = db.transaction("files", "readonly");
        const get = tx.objectStore("files").getAll();
        get.onsuccess = () => resolve(get.result as { id: string; name: string; type: string; size: number; blob: Blob }[]);
        get.onerror = () => reject(get.error);
      });
      return await Promise.all(
        rows.map(async (row) => {
          const bytes = new Uint8Array(await row.blob.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
          return { id: row.id, name: row.name, type: row.type, size: row.size, bytes: btoa(binary) };
        }),
      );
    } finally {
      db.close();
    }
  });
}

/** Attaches a file through the editor's paperclip and returns the id the note now references. */
export async function attachFile(
  page: Page,
  file: { name: string; mimeType: string; buffer: Buffer },
): Promise<string> {
  await openEditorMenu(page);
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByRole("button", { name: "Attach file", exact: true }).click();
  const chooser = await chooserPromise;
  await chooser.setFiles(file);
  // Read the marker from the stored note, not from the editor's text: the surface shows an attachment as
  // a chip named after the file, so the raw "attach:<id>" is in the markdown and not on the screen.
  let id = "";
  await expect
    .poll(
      async () => {
        const workspace = await readWorkspace(page);
        const hit = workspace.notes
          .map((note) => /attach:([A-Za-z0-9_-]+)/.exec(note.content)?.[1])
          .filter((value): value is string => Boolean(value))
          .pop();
        id = hit ?? "";
        return id;
      },
      { message: "the note must reference the file it was given", timeout: 15_000 },
    )
    .not.toBe("");
  return id;
}
