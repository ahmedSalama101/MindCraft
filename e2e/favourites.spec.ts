import { expect, test } from "@playwright/test";
import { goToSection, newNote, noteRow, openApp, setMode, uniqueTitle } from "./helpers";

/** The Favourites tab, driven the way a person reaches it: the tab beside Notes and Bookmarks, and the star
 *  on the reading bar as the only way to put something in it. The list's rules (order, the trashed note that
 *  stays out, the bookmark row) are pinned in lib/favourites-ui.test.ts; what is pinned here is that the tab
 *  exists in the real build, that it starts empty, and that a starred note shows up in it. */
test("the favourites tab", async ({ page }) => {
  await openApp(page);

  // Nothing starred yet: the tab is there, and it says what it is for.
  await goToSection(page, "Favourites");
  await expect(page.getByText("No favourites yet")).toBeVisible();
  for (const tab of ["Notes", "Bookmarks", "Favourites"]) {
    await expect(page.locator("aside").getByRole("button", { name: tab, exact: true })).toBeVisible();
  }

  // Star a note from the reading bar, then come back: it is in the list.
  await goToSection(page, "Notes");
  const title = uniqueTitle("Favourite check");
  await newNote(page, title, `# ${title}\n\nstarred from the reading bar\n`);
  await noteRow(page, title).click();
  await setMode(page, "read");
  await page.getByRole("button", { name: "Favourite", exact: true }).click();
  await expect(page.getByRole("button", { name: "Remove from favourites", exact: true })).toBeVisible();

  await goToSection(page, "Favourites");
  await expect(page.getByText(title)).toBeVisible();
  await expect(page.getByText("No favourites yet")).toHaveCount(0);

  // A favourite is a shortcut, not a move: the note is still in the notes tree.
  await goToSection(page, "Notes");
  await expect(noteRow(page, title)).toBeVisible();
});
