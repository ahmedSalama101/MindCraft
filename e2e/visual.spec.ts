import { expect, test, type Page } from "@playwright/test";
import { goToSection, openApp, openEditorMenu, readWorkspace, waitForWorkspace, setMode, bodyField } from "./helpers";

/**
 * The measuring stick for the Tailwind 4 migration (ADR-0020). Eight screens, two themes, two viewports,
 * 32 pictures, compared pixel for pixel against the committed baseline in e2e/visual-baseline/.
 *
 * Determinism is the whole job. What is pinned: the clock (Date is fixed), locale and time zone, reduced
 * motion, the notes themselves (written straight into IndexedDB with fixed ids and timestamps), the
 * theme (a saved choice in the settings record), the fonts (the
 * app ships its own, and the page waits for them), a hidden caret and no animations.
 *
 * The graph is deliberately not here. It is a live force simulation, so its frames differ from run to
 * run, and a picture of it would teach everyone to ignore red. The graph is covered by graph.spec.ts.
 */
const NOW = Date.parse("2026-12-01T10:00:00Z");
const DAY = 86_400_000;

const notes = [
  {
    id: "seedwelcome", title: "Welcome to MindCraft", folder: "", created: NOW - 9 * DAY, updated: NOW - 2 * 3600_000,
    content: "# Welcome to MindCraft\n\nNotes stay on this device. Link ideas with [[Project plan]] and [[Reading list]].\n\n## What to try\n\n- Write in Markdown\n- Press the command palette shortcut\n- [x] Install the app\n- [ ] Make a backup\n\n> A note is a place to think, not a place to file.\n\n```ts\nconst answer = 6 * 7;\n```\n",
  },
  {
    id: "seedplan", title: "Project plan", folder: "Work", created: NOW - 8 * DAY, updated: NOW - 3 * DAY,
    content: "# Project plan\n\n## Goals\n\n1. Ship the first beta\n2. Write the docs\n\nSee [[Welcome to MindCraft]].\n\n| Stage | Owner |\n| --- | --- |\n| Design | Sara |\n| Build | Omar |\n",
  },
  {
    id: "seedreading", title: "Reading list", folder: "Personal", created: NOW - 7 * DAY, updated: NOW - 5 * DAY,
    content: "# Reading list\n\n- A Pattern Language\n- The Mythical Man-Month\n\nRelated: [[Project plan]]\n",
  },
  {
    id: "seedarabic", title: "ملاحظات الاجتماع", folder: "Work", created: NOW - 6 * DAY, updated: NOW - 6 * DAY,
    content: "# ملاحظات الاجتماع\n\nتم الاتفاق على موعد التسليم الأسبوع القادم.\n\n- مراجعة التصميم\n- اختبار التطبيق على الهاتف\n",
  },
  {
    id: "seedideas", title: "Ideas", folder: "", created: NOW - 4 * DAY, updated: NOW - 4 * DAY,
    content: "# Ideas\n\nA graph of everything I have written. Search that finds a note by what it says.\n",
  },
  {
    id: "seedoldtrip", title: "Old trip notes", folder: "Personal", created: NOW - 30 * DAY, updated: NOW - 20 * DAY, deletedAt: NOW - 3 * DAY,
    content: "# Old trip notes\n\nPacking list and the train times.\n",
  },
  {
    id: "seedolddraft", title: "Abandoned draft", folder: "", created: NOW - 40 * DAY, updated: NOW - 35 * DAY, deletedAt: NOW - 10 * DAY,
    content: "# Abandoned draft\n\nNothing here worth keeping.\n",
  },
];
const folders = ["Work", "Personal"];

/** Replaces the workspace and the saved theme on the device with the fixture above, then reloads so the app reads them. */
async function seed(page: Page, theme: "dark" | "light", hotkeys?: Record<string, string>): Promise<void> {
  await openApp(page);
  // An empty device gets the app's own starter notes, written a moment after the first paint. Writing the
  // fixture before that lands let the starter notes overwrite it on a busy machine, so wait for them.
  await waitForWorkspace(page, (w) => w.notes.length > 0, "the app's starter notes on the device before the fixture replaces them");
  await page.evaluate(async ({ workspace, theme, hotkeys }) => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open("mindcraft");
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(["docs", "settings"], "readwrite");
      // A device that holds only the fixture: the documents are cleared first, so the notebook below is the
      // one the app starts on. Writing it beside a spaces index and a space record the app had already made
      // would be two notebooks that disagree, which the migration refuses (correctly) and the screen would
      // then photograph the starter notes instead of the fixture.
      tx.objectStore("docs").clear();
      tx.objectStore("docs").put({ key: "workspace", value: workspace });
      // The theme is a saved choice, the way a person leaves it: the record the app reads on load.
      // A saved shortcut is a preference like the theme: the record a person's own rebinding writes, read on load.
      tx.objectStore("settings").put({ key: "prefs", value: { schemaVersion: 2, rev: 1, theme, ...(hotkeys ? { hotkeys } : {}) } });
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }, { workspace: { notes, folders }, theme, hotkeys });
  await page.reload();
  // The fixture, on the device and read back, is the fact the rest of the screen depends on. Waiting for a
  // button name instead tied every one of the 32 screens to a control's label: the header's + is labelled
  // "New", so the wait failed before any picture was taken, on this branch and on main.
  await waitForWorkspace(page, (w) => w.notes.some((n) => n.id === "seedwelcome"), "the fixture's first note after the reload");
  // A fixture the app had to repair is not the fixture, and the repair banner would be in every picture.
  await expect(page.getByText(/Kept every stored note/), "the app loaded the fixture without repairing it").toHaveCount(0);
  expect((await readWorkspace(page)).notes.map((n) => n.id).sort(), "the device holds the fixture, not the starter notes").toEqual(notes.map((n) => n.id).sort());
}

/** The page is still when the fonts are in, the network is idle and two frames have been painted. */
async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready);
  await page.waitForLoadState("networkidle");
  await page.evaluate(() => new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r()))));
}

const viewports = {
  phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true },
  desktop: { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
} as const;

type Screen = {
  name: string;
  /** Saved shortcuts this screen needs, in the stored form the app writes ("Mod+Alt+Shift+K"). */
  hotkeys?: Record<string, string>;
  show: (page: Page, size: keyof typeof viewports) => Promise<void>;
};

/** Three modifiers and a letter: the longest label a rebinding can produce, so the header chip is in its worst
 *  case. It reads "Shift Alt Cmd/Ctrl K", 20 characters in a chip that has 6rem to hold it. */
const LONG_CHORD = "Mod+Alt+Shift+K";

const screens: Screen[] = [
  {
    name: "notes-list",
    show: async (page, size) => {
      if (size === "phone") await goToSection(page, "Notes");
      await expect(page.getByRole("button", { name: /^Welcome to MindCraft/ })).toBeVisible();
    },
  },
  {
    name: "notes-list-chord",
    hotkeys: { "palette.toggle": LONG_CHORD },
    show: async (page, size) => {
      // The chip for the command palette, carrying the longest label a person's own binding can give it. It
      // is drawn inside the search field, which is where it moved when the field replaced the header button.
      // The chip is hidden below the md breakpoint, so the phone picture is the list with the field and no
      // chip: the shortcut is a keyboard affordance and a phone has no keyboard to show it on.
      if (size === "phone") await goToSection(page, "Notes");
      await expect(page.getByRole("textbox", { name: "Search notes" })).toBeVisible();
      if (size === "desktop") {
        await expect(page.locator("kbd", { hasText: "Shift Alt Cmd/Ctrl K" }), "the field carries the chord").toBeVisible();
      }
      await expect(page.getByRole("button", { name: /^Welcome to MindCraft/ })).toBeVisible();
    },
  },
  {
    name: "editor-read",
    show: async (page) => {
      await page.getByRole("button", { name: /^Welcome to MindCraft/ }).first().click();
      await setMode(page, "read");
      await expect(page.getByRole("heading", { name: "What to try" })).toBeVisible();
    },
  },
  {
    name: "editor-edit-menu",
    show: async (page) => {
      await page.getByRole("button", { name: /^Welcome to MindCraft/ }).first().click();
      await expect(bodyField(page)).toBeVisible();
      await openEditorMenu(page);
      await expect(page.getByRole("button", { name: "Move to Trash" })).toBeVisible();
    },
  },
  {
    name: "palette",
    show: async (page) => {
      await page.keyboard.press("Control+k");
      await expect(page.getByRole("dialog").or(page.getByPlaceholder(/command|type/i)).first()).toBeVisible();
    },
  },
  {
    name: "settings-accent",
    show: async (page) => {
      await goToSection(page, "More");
      await expect(page.getByRole("slider", { name: "Accent hue" })).toBeVisible();
    },
  },
  {
    name: "settings-shortcuts",
    hotkeys: { "palette.toggle": LONG_CHORD },
    show: async (page) => {
      await goToSection(page, "More");
      const reset = page.getByRole("button", { name: /^Reset shortcut for Command palette/ });
      // The row is only different from the default when the saved binding is in force, so the Reset button is the
      // proof that the fixture's shortcut was read and not dropped.
      await expect(reset).toHaveCount(1);
      // The section title goes near the top of the pane with a little air above it, so the changed row below it is in
      // the picture on both viewports. The fonts are awaited first and the pane is reset to the top before the
      // position is measured: measuring before the fonts land gave a scroll taken from a different layout, and one
      // runner run then photographed the pane 28% away from the baseline. The pane is named outright rather than
      // found by walking up to the first scrollable ancestor, which also picked the wrong element once.
      await page.evaluate(async () => {
        await document.fonts.ready;
        const title = [...document.querySelectorAll("h3")].find((h) => h.textContent?.trim() === "Keyboard shortcuts");
        const pane = title?.closest(".overflow-auto");
        if (!title || !pane) return;
        pane.scrollTop = 0;
        await new Promise<void>((r) => requestAnimationFrame(() => requestAnimationFrame(() => r())));
        pane.scrollTop = title.getBoundingClientRect().top - pane.getBoundingClientRect().top - 24;
      });
      // Both ends of the row in the picture: the section title above it, and the Reset that a changed shortcut adds.
      await expect(page.getByRole("heading", { name: "Keyboard shortcuts" })).toBeInViewport();
      await expect(reset).toBeInViewport();
    },
  },
  {
    name: "trash",
    show: async (page, size) => {
      // The phone reaches the trash from More; the desktop has it in the sidebar of the Notes tab.
      await goToSection(page, size === "phone" ? "More" : "Notes");
      await page.getByRole("button", { name: /^Trash \(2\)/ }).first().click();
      await expect(page.getByText("Old trip notes").first()).toBeVisible();
    },
  },
];

for (const [size, options] of Object.entries(viewports) as [keyof typeof viewports, (typeof viewports)[keyof typeof viewports]][]) {
  for (const theme of ["dark", "light"] as const) {
    test.describe(`${size} ${theme}`, () => {
      test.use({ ...options, locale: "en-US", timezoneId: "UTC", colorScheme: theme });

      for (const screen of screens) {
        test(`${screen.name}`, async ({ page }) => {
          await page.emulateMedia({ reducedMotion: "reduce", colorScheme: theme });
          await page.clock.setFixedTime(new Date(NOW));
          await seed(page, theme, screen.hotkeys);
          // The saved theme, not the device, decides the page: the class is what the app painted from it.
          await expect(page.locator("html")).toHaveClass(theme === "light" ? /light/ : /^(?!.*light)/);
          await screen.show(page, size);
          await settle(page);
          // Fifty pixels are tolerated, and no more. Two runner instances drawing the same commit disagreed by 2
          // pixels on one screen the first time this was measured and by 10 on another, which is rasterisation
          // noise rather than a change - and once the job started blocking, that noise failed it. The smallest
          // real movement measured since is 592 pixels (the phone list after the motion layer landed), so a
          // tolerance of 50 absorbs the noise and still catches anything a person would see.
          await expect(page).toHaveScreenshot(`${screen.name}--${theme}--${size}.png`, {
            animations: "disabled", caret: "hide", maxDiffPixels: 50, threshold: 0.01,
          });
        });
      }
    });
  }
}
