/** Painting the theme, and the inline script that paints it before the first frame.
 *
 *  The theme is a `light` class on <html>; everything else is a CSS token in app/globals.css. The saved
 *  value lives in the settings record (lib/settings.ts) and is mirrored into localStorage so this script
 *  can read it synchronously, before the first paint. ADR-0012 amendment 1 is the decision; the mirror is
 *  never the only home of a value, and a mirror that cannot be read costs one frame of the default theme.
 */
import { hexToTriplet } from "./accent";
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

/** The accent is three tokens, and they are set from the resolved values rather than from the hue: the maths
 *  that keeps text at 4.5:1 lives in lib/accent.ts and runs once, when the preference changes, not on every
 *  paint. */
export function applyAccent(tokens: { accent: string; onAccent: string; accentInk: string }) {
  try {
    const style = document.documentElement.style;
    style.setProperty("--accent", hexToTriplet(tokens.accent));
    style.setProperty("--on-accent", hexToTriplet(tokens.onAccent));
    style.setProperty("--accent-ink", hexToTriplet(tokens.accentInk));
  } catch {
    /* ignore: a document that cannot be touched cannot be painted either */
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
  'if(t==="light")document.documentElement.classList.add("light");' +
  'var a=m&&[m.accent,m.onAccent,m.accentInk];' +
  'if(a&&a.every(function(v){return typeof v==="string"&&/^#[0-9a-f]{6}$/i.test(v)})){' +
  'var d=document.documentElement.style,' +
  'x=function(v){v=v.slice(1);return parseInt(v.slice(0,2),16)+" "+parseInt(v.slice(2,4),16)+" "+parseInt(v.slice(4,6),16)};' +
  'd.setProperty("--accent",x(a[0]));d.setProperty("--on-accent",x(a[1]));d.setProperty("--accent-ink",x(a[2]))}' +
  '}catch(e){}';
