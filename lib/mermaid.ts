/** A ```mermaid fence as a diagram, drawn after the note has painted, from a library that is not in the
 *  initial bundle.
 *
 *  The renderer leaves the fence as escaped text in a plain code block (lib/markdown.ts), so opening a
 *  note never waits for mermaid and a note with no diagram never loads it at all. The first note that
 *  actually carries one pulls the chunk in; until it lands the reader sees the source, which is the code
 *  block the fence already was, and then the diagram replaces it.
 *
 *  Two things about mermaid decide the shape of this file:
 *
 *  1. It writes the diagram's CSS into a `<style>` element inside the SVG it returns. The app's policy
 *     (scripts/csp-policy.mjs) is `style-src 'self'` plus the one hash the note editor's own stylesheet
 *     carries, with no `'unsafe-inline'`, so the browser refuses that element: the SVG would arrive with no colours and no spacing, and on the dark
 *     theme black text on a dark page. The policy is not this feature's to change, so the stylesheet is
 *     taken out of the SVG and installed through the CSSOM instead (`adoptRules`), which the policy does
 *     not govern and which the app controls. Nothing is loosened, and a browser without constructable
 *     stylesheets is refused a diagram rather than shown a broken one (`supportsAdoptedStyles`).
 *  2. It measures its labels with that stylesheet applied. With the style element blocked the boxes come
 *     out the wrong size (a 48px-tall node measured at 80px), so the first pass over a stylesheet that is
 *     not installed yet is used only to read the CSS: it is installed, and the diagram is drawn a second
 *     time with it in place. Once a sheet is installed, later diagrams of the same kind draw in one pass.
 */
/** The fence language this file answers to, and the classes and attributes the hydration pass keys on. */
export const MERMAID_LANG = "mermaid";
/** The box that replaces the fence, the element the SVG goes into, and the visible error. */
export const BLOCK_CLASS = "mermaid-block";
export const DIAGRAM_CLASS = "mermaid-diagram";
export const ERROR_CLASS = "mermaid-error";
/** On the box: "pending" while it is being drawn, "settled" once the diagram is in place, "error" when
 *  the source could not be drawn and the code block is showing instead. Tests and the visual harness wait
 *  on this instead of sleeping. */
export const STATE_ATTR = "data-mermaid";
export const STATE_PENDING = "pending";
export const STATE_SETTLED = "settled";
export const STATE_ERROR = "error";
/** The theme a diagram was drawn for. A theme switch re-draws every settled box whose value is stale. */
export const THEME_ATTR = "data-mermaid-theme";

/** A diagram larger than this is not drawn: the code block stays, with the reason. Mermaid lays a graph
 *  out on the main thread and its cost is not linear in the source, so one hostile note must not be able
 *  to ask for an unbounded amount of it. 20,000 characters is far past any diagram a person writes. */
export const MAX_MERMAID_CHARS = 20_000;

type Mermaid = typeof import("mermaid").default;

let mermaidPromise: Promise<Mermaid> | null = null;

/** The mermaid chunk, fetched once per page and only by a note that has a diagram in it. */
function loadMermaid(): Promise<Mermaid> {
  mermaidPromise ??= import("mermaid").then((mod) => mod.default);
  return mermaidPromise;
}

/** Whether a diagram can be styled at all in this browser. Constructable stylesheets are the only route
 *  the policy leaves open, so without them a diagram would be an unstyled SVG; the fence stays a code
 *  block instead. Chrome 73+, Safari 16.4+, Firefox 101+. */
export function supportsAdoptedStyles(): boolean {
  return (
    typeof CSSStyleSheet === "function" &&
    typeof CSSStyleSheet.prototype.replaceSync === "function" &&
    "adoptedStyleSheets" in Document.prototype
  );
}

/** The app's two themes, as mermaid names them. Dark is the app's default; `light` is a class on <html>. */
export function mermaidTheme(isLight: boolean): "dark" | "default" {
  return isLight ? "default" : "dark";
}

/** The one colour the library's own theme gets wrong here: an edge label is drawn on its own background
 *  chip, which the dark theme leaves light, so "yes" on an arrow reads as a stray light box on a dark
 *  sheet. It is the sunken field of the theme in use (app/globals.css), so the chip sits on the sheet. */
export function mermaidThemeVariables(isLight: boolean): Record<string, string> {
  return { edgeLabelBackground: isLight ? "#F5F4F0" : "#1B1E24" };
}

/** The SVG without the `<style>` element mermaid put in it, and that element's rules on their own. */
export function stripDiagramStyle(svg: string): { svg: string; css: string } {
  const doc = new DOMParser().parseFromString(svg, "text/html");
  const styles = Array.from(doc.querySelectorAll("style"));
  const css = styles.map((el) => el.textContent ?? "").join("\n");
  for (const el of styles) el.remove();
  const body = doc.body;
  return { svg: body ? body.innerHTML : svg, css };
}

/** Every rule mermaid writes is scoped to the diagram's id, and every diagram has its own id. Swapping the
 *  id for the box's class lets one installed sheet serve every diagram of that kind and theme, so a note
 *  with five flowcharts installs one stylesheet rather than five. */
export function normaliseRules(css: string, id: string): string {
  // Only the selectors move. `url(#<id>-gradient)` is a reference to an element inside the diagram, not a
  // selector: the SVG keeps its own id, so those references still resolve and must be left alone.
  return css.replace(new RegExp(`(?<!\\()#${id}\\b`, "g"), `.${DIAGRAM_CLASS}`);
}

/** The stylesheets already installed, per theme. Keyed by the rules themselves: the same diagram type on
 *  the same theme installs nothing new and therefore draws in one pass. */
const installed = new Map<string, Set<string>>();

/** Installs a diagram's rules through the CSSOM. True when they were new, which is also the signal that
 *  the pass they came from was measured without them and the diagram has to be drawn again. */
function adoptRules(css: string, theme: string): boolean {
  if (!css || !supportsAdoptedStyles()) return false;
  let seen = installed.get(theme);
  if (!seen) {
    seen = new Set<string>();
    installed.set(theme, seen);
  }
  if (seen.has(css)) return false;
  try {
    const sheet = new CSSStyleSheet();
    sheet.replaceSync(css);
    document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet];
    seen.add(css);
    return true;
  } catch {
    // A browser that refuses the sheet gets an unstyled diagram rather than a failed one; the caller
    // cannot tell the difference, and there is nothing else to try.
    return false;
  }
}

/** Draws one diagram and returns its SVG. Throws whatever mermaid throws for a source it cannot read,
 *  which the caller turns into the code block plus a visible error.
 *
 *  `securityLevel: "strict"` is mermaid's own setting for untrusted text: labels are sanitised by the
 *  DOMPurify it bundles, click handlers and `javascript:` targets are refused, and HTML labels are
 *  sanitised rather than trusted. Nothing here relaxes it, and the output is inserted as an SVG that
 *  contains no scripts by construction. */
export async function renderDiagram(source: string, isLight: boolean, id: string): Promise<string> {
  const mermaid = await loadMermaid();
  const theme = mermaidTheme(isLight);
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme,
    themeVariables: mermaidThemeVariables(isLight),
    // A source mermaid cannot parse is this app's error to show, in this app's words: it must not draw its
    // own error diagram into the page and then throw as well.
    suppressErrorRendering: true,
    // Bounds on what one diagram may cost, in the library's own terms.
    maxTextSize: MAX_MERMAID_CHARS,
    maxEdges: 500,
  });
  const first = await mermaid.render(id, source);
  const once = stripDiagramStyle(first.svg);
  if (!adoptRules(normaliseRules(once.css, id), theme)) return once.svg;
  const second = await mermaid.render(id, source);
  return stripDiagramStyle(second.svg).svg;
}
