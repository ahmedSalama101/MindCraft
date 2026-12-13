/** Which address this build was made for, and what it must say about itself.
 *
 *  He decided (Dec 2026) that Vercel is the app and the GitHub Pages site is a test copy. The two are
 *  different origins, so they are different notebooks: a note written on one is not in the other, and the
 *  person writing it has no way to see that from the screen. So the test copy says so, in one line, at the
 *  top - not as a redirect, because he still uses it for testing.
 *
 *  The base path is baked in at build time, which is what makes this honest: the Pages build is the only one
 *  with `/MindCraft`, and the Vercel build has none.
 */
export const MAIN_APP = "https://mindcraft-topaz.vercel.app";

export type TestCopy = { line: string; href: string };

export function testCopyNotice(basePath: string | undefined): TestCopy | null {
  if (basePath !== "/MindCraft") return null;
  return {
    line: "Test copy. Notes you write here stay in this browser and do not move to the main app.",
    href: MAIN_APP,
  };
}
