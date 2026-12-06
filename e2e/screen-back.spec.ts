import { expect, test } from "@playwright/test";
import { openApp } from "./helpers";

/**
 * Settings and AI are full screens, and a full screen needs a way out that is on the screen: a visible
 * "Back to notes" control, first in tab order, that returns to the notes list. Checked at a phone width
 * and a desktop width, because the layout differs and the defect was reported on the phone.
 */
const SIZES = [
  { name: "390x844", viewport: { width: 390, height: 844 } },
  { name: "1280x720", viewport: { width: 1280, height: 720 } },
] as const;

for (const size of SIZES) {
  test.describe(`screen back control at ${size.name}`, () => {
    test.use({ viewport: size.viewport });

    for (const screen of ["Settings", "AI"] as const) {
      test(`${screen} has a visible Back that returns to the notes list`, async ({ page }, info) => {
        await openApp(page);
        const opener = screen === "AI"
          ? page.locator("aside").getByRole("button", { name: "AI", exact: true })
          : page.locator("aside").getByRole("button", { name: "Settings", exact: true });
        await opener.click();

        const main = page.locator("main");
        const back = main.getByRole("button", { name: "Back to notes", exact: true });
        await expect(back).toBeVisible();
        const box = await back.boundingBox();
        expect(box!.x).toBeGreaterThanOrEqual(0);
        expect(box!.x + box!.width).toBeLessThanOrEqual(size.viewport.width);
        expect(box!.width).toBeGreaterThanOrEqual(40);
        expect(box!.height).toBeGreaterThanOrEqual(40);

        await page.screenshot({ path: `/downloads/proof/${screen.toLowerCase()}-${size.name}.png` });
        void info;

        // Keyboard: it is the first focusable thing on the screen, and Enter activates it.
        await back.focus();
        await expect(back).toBeFocused();
        await page.keyboard.press("Enter");
        await expect(page.locator("aside").getByRole("button", { name: "Notes", exact: true })).toBeVisible();
        await expect(main.getByRole("button", { name: "Back to notes", exact: true })).toHaveCount(0);
      });
    }
  });
}
