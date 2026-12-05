import { expect, test } from "@playwright/test";
import {
  newNote,
  noteRow,
  openApp,
  readWorkspace,
  reloadApp,
  scriptDialogs,
  uniqueTitle,
  waitForWorkspace,
} from "./helpers";

/**
 * Two tabs are ordinary: a desktop browser, a PWA window and a browser tab, or a phone that kept the
 * app open while another window was used. The app saves the whole workspace as one snapshot from the
 * memory of the tab that saves, so a tab opened a while ago can write a snapshot that predates
 * another tab's note and erase it without a word.
 *
 * This asserts the outcome, not the mechanism: after both tabs have written, every note either tab
 * created is still on the device, and both tabs agree with the device after a reload. It does not care
 * whether the fix is a version check, a merge, a re-read before writing, or a message between tabs.
 *
 * It fails on a build where the second tab's save drops the first tab's note.
 *
 * KNOWN DEFECT, MARKED test.fail (added 2026-12-05). Cause, in one line: every save writes the whole
 * workspace from the memory of the tab that saves, so a tab whose picture predates another tab's write
 * overwrites it. Measured on main 19b3f4d and on PR #23 at 8c55482: the note written in tab A is gone
 * from IndexedDB after tab B saves, and both tabs show the same list after a reload.
 *
 * The obligation is on the fix, not on memory: the commit that lands the two-tab fix must delete the
 * test.fail() call below, in the same commit. Until then this test is expected to fail, and the run
 * only goes red if it passes, which means the fix landed without the marker coming off.
 */
test("a note written in one tab is not lost when another tab saves", async ({ page, context }) => {
  test.fail(true, "known defect: a save from one tab overwrites a note another tab wrote; delete this marker in the fix commit");
  scriptDialogs(page);
  await openApp(page);
  await waitForWorkspace(page, (workspace) => workspace.notes.length > 0, "the seeded notes committed to the device");

  // The second tab opens before the first tab's note exists, so its picture of the workspace is
  // already stale by the time it saves. That is how a person gets here: nothing unusual, just two tabs.
  const second = await context.newPage();
  scriptDialogs(second);
  await openApp(second);

  const title = uniqueTitle("Two tab note");
  await newNote(page, title, `# ${title}\n\nwritten in the first tab\n`);
  await waitForWorkspace(page, (workspace) => workspace.notes.some((n) => n.title === title), "the first tab's note on the device");

  // The second tab edits a different note. It has no idea the workspace changed underneath it.
  await second.getByRole("button", { name: "Welcome to MindCraft", exact: true }).click();
  const body = second.getByPlaceholder(/Start writing/);
  await body.fill(`${await body.inputValue()}\n- edited in the second tab\n`);
  await waitForWorkspace(
    second,
    (workspace) => workspace.notes.some((n) => n.title === "Welcome to MindCraft" && n.content.includes("edited in the second tab")),
    "the second tab's edit on the device",
  );

  // The device is the source of truth. Both writes must be there.
  const device = await readWorkspace(page);
  expect(
    device.notes.map((n) => n.title),
    "a note written in one tab must not disappear when another tab saves",
  ).toContain(title);
  expect(
    device.notes.some((n) => n.title === "Welcome to MindCraft" && n.content.includes("edited in the second tab")),
    "the other tab's edit must not be lost either",
  ).toBe(true);

  // And both tabs agree with the device after a reload, which is what the person does next.
  await reloadApp(page);
  await reloadApp(second);
  await expect(noteRow(page, title), "the first tab must still show its note after a reload").toBeVisible();
  await expect(noteRow(second, title), "the second tab must see the other tab's note after a reload").toBeVisible();
});
