export type Theme = "dark" | "light";
export const THEME_KEY = "mindcraft:theme";

export function loadTheme(): Theme {
  try {
    return localStorage.getItem(THEME_KEY) === "light" ? "light" : "dark";
  } catch {
    return "dark";
  }
}

export function applyTheme(t: Theme) {
  try {
    document.documentElement.classList.toggle("light", t === "light");
  } catch {
    /* ignore */
  }
  try {
    localStorage.setItem(THEME_KEY, t);
  } catch {
    /* ignore */
  }
}

/** Runs before first paint so the opening frame is already the right theme. */
export const THEME_BOOT =
  'try{if(localStorage.getItem("mindcraft:theme")==="light")document.documentElement.classList.add("light")}catch(e){}';
