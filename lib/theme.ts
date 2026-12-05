/** Painting the theme, and the inline script that paints it before the first frame.
 *
 *  The theme is a `light` class on <html>; everything else is a CSS token in app/globals.css. The saved
 *  value lives in the settings record (lib/settings.ts) and is mirrored into localStorage so this script
 *  can read it synchronously, before the first paint. ADR-0012 amendment 1 is the decision; the mirror is
 *  never the only home of a value, and a mirror that cannot be read costs one frame of the default theme.
 */
import { MIRROR_KEY } from "./settings";

export type Theme = "dark" | "light";

/** Where the theme lived before the settings record, read once so an existing install keeps the theme it
 *  was already using when the record is created for the first time. */
export const LEGACY_THEME_KEY = "mindcraft:theme";

export function legacyTheme(): Theme {
  try {
    return localStorage.getItem(LEGACY_THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

/** The class is the only thing the app has to change to repaint, so this is the whole apply path. */
export function applyTheme(t: Theme) {
  try {
    document.documentElement.classList.toggle("light", t === "light");
  } catch {
    /* ignore: a document that cannot be touched cannot be painted either */
  }
}

/** Runs before first paint so the opening frame is already the right theme.
 *
 *  It reads the mirror object the settings record is mirrored into. Three cases, in order: a readable
 *  mirror paints its resolved theme; no mirror falls back to the theme key older builds wrote; nothing at
 *  all paints the default. Everything is inside try/catch, because a corrupt mirror may never be a reason
 *  for the app not to paint. It stays inline and hashed (scripts/csp-policy.mjs), so the policy is
 *  unchanged.
 */
export const THEME_BOOT =
  'try{var s=localStorage.getItem("' +
  MIRROR_KEY +
  '"),m=s?JSON.parse(s):null,' +
  't=m&&(m.resolvedTheme==="light"||m.resolvedTheme==="dark")?m.resolvedTheme:' +
  '(localStorage.getItem("' +
  LEGACY_THEME_KEY +
  '")==="light"?"light":"dark");' +
  'if(t==="light")document.documentElement.classList.add("light")}catch(e){}';
