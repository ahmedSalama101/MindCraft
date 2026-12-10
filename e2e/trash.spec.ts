import { expect, test } from "@playwright/test";
import { newNote, noteRow, openApp, openEditorMenu, openNote, readWorkspace, reloadApp, uniqueTitle, waitForWorkspace, expectBodyText, expectBodyWords } from "./helpers";

/**
 * The trash: a delete must be reversible, and permanent removal must need both confirmations.
 *
 * This file is the only place the app's trash is driven. On a build without a trash (main before
 * PR #23 lands) the two tests skip with the reason on screen, and notes.spec.ts covers the permanent
 * delete that build actually has. The skip disappears on its own once the trash is merged: the test
 * branches on the UI it finds, not on a branch name.
 */
test.describe("trash", () => {
  test("delete moves the note to the trash, restore brings it back, and emptying the trash needs two confirmations", async ({
    page,
  }) => {
    await openApp(page);
    const title = uniqueTitle("Trashed note");
    const content = `# ${title}\n\nthis note must come back exactly as it was\n`;
    await newNote(page, title, content);

    const created = await readWorkspace(page);
    const id = created.notes.find((n) => n.title === title)?.id;
    expect(id, "the note must exist on the device before it can be deleted").toBeTruthy();

    await openEditorMenu(page);
    const toTrash = page.getByRole("button", { name: "Move to Trash" });
    if ((await toTrash.count()) === 0) {
      // Skip only for the build shape we know: a permanent "Delete note". Anything else means the
      // affordance moved or was renamed, and a silent skip would hide exactly that.
      expect(
        await page.getByRole("button", { name: "Delete note" }).count(),
        "the editor menu must offer either \"Move to Trash\" (a build with a trash) or \"Delete note\" (a build without one); with neither, this suite needs updating",
      ).toBe(1);
      test.skip(
        true,
        "this build has no trash: delete is permanent here and notes.spec.ts covers it; the trash screen arrives with PR #23",
      );
    }
    await toTrash.click();
    // The question is the app's own dialog now, not a native one: a client that suppresses native dialogs
    // used to answer "no" here and the delete silently did nothing.
    const moveDialog = page.getByRole("dialog", { name: "Move to Trash?" });
    await expect(moveDialog).toBeVisible();
    await expect(moveDialog).toContainText("restore it from there");
    await moveDialog.getByRole("button", { name: "Move to Trash" }).click();

    // Gone from the tree, still on the device. A delete that removed the row fails right here.
    await expect(noteRow(page, title)).toHaveCount(0);
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.id === id && n.deletedAt !== undefined),
      "the deleted note kept on the device with a deletedAt stamp",
    );

    // The trash screen lists it, and restore puts it back with its text intact.
    await page.getByRole("button", { name: /^Trash \(\d+\)$/ }).click();
    await expect(page.getByRole("heading", { name: "Trash" })).toBeVisible();
    await expect(page.getByText(title, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Restore" }).first().click();
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.id === id && n.deletedAt === undefined),
      "the restored note back in the live workspace",
    );
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(noteRow(page, title)).toBeVisible();
    const body = await openNote(page, title);
    await expectBodyWords(page, content);

    await reloadApp(page);
    await expect(noteRow(page, title)).toBeVisible();

    // Delete again, then answer the first question yes and the second no. Nothing may be purged.
    await openNote(page, title);
    await openEditorMenu(page);
    await page.getByRole("button", { name: "Move to Trash" }).click();
    await page.getByRole("dialog", { name: "Move to Trash?" }).getByRole("button", { name: "Move to Trash" }).click();
    await waitForWorkspace(
      page,
      (workspace) => workspace.notes.some((n) => n.id === id && n.deletedAt !== undefined),
      "the note back in the trash",
    );
    await page.getByRole("button", { name: /^Trash \(\d+\)$/ }).click();
    await expect(page.getByRole("heading", { name: "Trash" })).toBeVisible();

    // First attempt: answer the first question yes and the second one no. Nothing may be purged.
    await page.getByRole("button", { name: "Empty trash" }).click();
    const emptyDialog = page.getByRole("dialog", { name: "Empty the trash?" });
    await expect(emptyDialog).toBeVisible();
    await expect(emptyDialog, "the first question says it is permanent").toContainText("permanently");
    await emptyDialog.getByRole("button", { name: "Empty trash" }).click();
    await expect(emptyDialog, "the second question says it cannot be undone").toContainText("cannot be undone");
    await emptyDialog.getByRole("button", { name: "Cancel" }).click();
    await expect(emptyDialog).toHaveCount(0);
    expect(
      (await readWorkspace(page)).notes.some((n) => n.id === id),
      "a single yes must not purge the note",
    ).toBe(true);
    await expect(page.getByText(title, { exact: true })).toBeVisible();

    // Both questions answered yes: now the note is gone from the device, not only from the screen.
    await page.getByRole("button", { name: "Empty trash" }).click();
    const bothDialog = page.getByRole("dialog", { name: "Empty the trash?" });
    await bothDialog.getByRole("button", { name: "Empty trash" }).click();
    await expect(bothDialog).toContainText("cannot be undone");
    await bothDialog.getByRole("button", { name: "Empty trash" }).click();
    await waitForWorkspace(page, (workspace) => !workspace.notes.some((n) => n.id === id), "the purged note gone from the device");
    await expect(page.getByText("The trash is empty. Deleted notes stay here until you empty it.")).toBeVisible();

    await page.getByRole("button", { name: "Back", exact: true }).click();
    await expect(noteRow(page, title)).toHaveCount(0);
    await reloadApp(page);
    await expect(noteRow(page, title)).toHaveCount(0);
    expect((await readWorkspace(page)).notes.some((n) => n.id === id)).toBe(false);
  });
});
