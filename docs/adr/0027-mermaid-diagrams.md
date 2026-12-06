# ADR-0027: A ```mermaid fence is drawn by a library that is not in the first load

- Status: accepted, 2026-12-06.
- Date: 2026-12-06
- Relates to: `lib/mermaid.ts`, `lib/mermaid-hydrate.ts`, `components/ProseHydrator.tsx`, `app/globals.css`, the sanitiser hook in `lib/markdown.ts`, `scripts/csp-policy.mjs`, ADR-0020 (the size metrics).
- Does not change: `renderMarkdown` staying synchronous and pure, the CSP, the fence's meaning in the editor, or anything the renderer emits.

## Context

Diagrams were asked for as part of the Obsidian feature set, and approved on one condition: the app must not get slower. Two facts about this app and one about mermaid decide the shape of the change.

**The reader is synchronous and cheap.** `renderMarkdown` is a pure function of (text, notes) and it is what the editor, the live preview, the embeds and the assistant panel all call. Formulas and code already follow the same rule: the renderer emits a placeholder or escaped text, and a pass after paint (`lib/math-hydrate.ts`, `lib/highlight-hydrate.ts`) turns it into the finished thing. A diagram has to follow it too, or opening a note waits for a 2.3 MB library.

**The policy forbids inline styles.** `scripts/csp-policy.mjs` serves `style-src 'self'` with no `'unsafe-inline'` and no hashes, and it is injected into every exported page at build time. Mermaid writes the diagram's CSS into a `<style>` element inside the SVG it returns.

**Mermaid measures with that CSS applied.** Its layout reads `getBBox` on the labels while the rules are live, so with the style element refused the diagram does not merely arrive uncoloured: it arrives with the wrong geometry. Measured in Chrome against this app's policy, the same three-node flowchart came out with 80px-tall nodes instead of 48px, and a 222px viewBox instead of 190px.

Mermaid 12.4.1 (MIT) pulls d3, cytoscape, elkjs, katex, marked and roughjs with it: 2,365 KB decoded, 682 KB gzip, in 19 chunks.

## Options considered

1. **Import mermaid in the renderer and draw the fence there.** Rejected: it puts the library in the initial bundle and makes every note's open wait for it, which is the one thing this was not allowed to do.
2. **Add `mermaid` to the highlighter's `ALIASES`.** Rejected: colouring a fence is not drawing a diagram. It would also add a grammar that renders nothing.
3. **Lazy import, and use the SVG exactly as mermaid returns it.** Rejected on measurement, not on principle: with the `<style>` element refused the diagram is black on a dark page, and the boxes are sized for text measured without its rules.
4. **Relax the policy**: `style-src 'unsafe-inline'`, or a hash for mermaid's stylesheet. Rejected. The first is the loosening the CSP exists to avoid. The second cannot be pinned: the rules are generated per diagram type, per theme, and per `classDef` written in the note, so the hash is different for every diagram anyone writes.
5. **Display the SVG through a `blob:` URL in an `<img>`.** Rejected: it isolates mermaid's styles from the page, which is the right instinct, but it inherits option 3's wrong measurements, loses selectable text, and the image document can only use system fonts.
6. **Lazy import, take the stylesheet out of the SVG, install it through the CSSOM, and draw a second time with it in place.** Chosen. The policy is untouched, the geometry is right, and the cost is one extra draw the first time a given stylesheet is seen.

## Decision

### The fence, and when mermaid is fetched

The renderer is not changed. A ```mermaid fence leaves `lib/markdown.ts` the way every fence does: `<pre data-hl="settled"><code class="language-mermaid">…</code></pre>`. It is settled rather than pending because there is no grammar to wait for.

`lib/mermaid-hydrate.ts` runs from `ProseHydrator`, which is mounted once for the whole document, so every reader surface (Read mode, the assistant panel, the assist sheet) is covered by one pass. It finds `pre > code.language-mermaid`, replaces the `pre` with a box that holds the diagram and the code block, and only then calls `renderDiagram`. That function is where `import("mermaid")` lives, so a note without a diagram never fetches anything: measured in the browser, opening a note of plain text after the app had loaded added no requests at all.

The code block stays in the box, hidden while the diagram shows. A source mermaid refuses brings it back with a visible reason above it, so a broken diagram costs the reader the diagram and nothing else.

### The stylesheet, and the second draw

`stripDiagramStyle` takes the `<style>` element out of the SVG and keeps its rules. The rules are then installed with `document.adoptedStyleSheets`, which the policy does not govern because it is not an inline style in the document.

Two details make that work:

- **The id becomes the box's class.** Mermaid scopes every rule to the diagram's id, and every diagram has its own, so one installed sheet would serve one diagram. `normaliseRules` swaps `#<id>` for `.mermaid-diagram` before installing, and one sheet then serves every diagram of that kind. References such as `url(#<id>-gradient)` point at elements inside the diagram rather than at selectors, so they are left alone: the SVG keeps its id and they still resolve.
- **The first draw of a new stylesheet is thrown away.** It was measured with the rules refused, so the diagram is drawn once more with the sheet live. Once a sheet is installed, later diagrams of the same kind draw in one pass. In the browser, the second draw measured 48px-tall nodes, which is exactly what the same diagram measures with no policy at all.

### The theme

Mermaid has its own themes, so a diagram is drawn for the theme in use: `dark` for the app's dark theme, `default` for the light one. A theme switch is a class on `<html>` and nothing else, so `ProseHydrator` also watches that class and the pass redraws any settled box whose `data-mermaid-theme` is stale. Measured from the painted colours in the browser: label contrast 11.16:1 on the dark theme and 12.63:1 on the light one.

### What mermaid is allowed to do

`securityLevel: "strict"`, which is mermaid's setting for untrusted text: labels are sanitised by the DOMPurify it bundles, click handlers and `javascript:` targets are refused, and HTML labels are sanitised rather than trusted. `suppressErrorRendering` is on so a source it cannot parse is this app's error to show rather than a diagram drawn by the library and an exception on top. `maxTextSize` and `maxEdges` bound what one note can ask for, and a fence over `MAX_MERMAID_CHARS` (20,000) is refused without mermaid being asked at all.

### The sanitiser

Mermaid sanitises its finished SVG through `DOMPurify.sanitize`, and in this app that call lands on the same `dompurify` module instance the note renderer uses. The hook `lib/markdown.ts` registers therefore runs over every element of the diagram, and it removes exactly what the diagram is made of: class names that are not in `ALLOWED_CLASSES`, inline styles outside a formula, `role`, `aria-*` and `data-*`. The SVG mermaid returns has `class="flowchart"`; the SVG that reached the page had only `id`, `width`, `xmlns` and `viewBox`.

So the sanitiser learns the diagram's vocabulary, the same bargain it already makes with KaTeX through `MATH_CLASS`: inside an `<svg>`, a class name that looks like the library's (`^[a-z][a-z0-9_-]{0,40}$`) is kept, an inline style is kept if its value passes the same check a formula's does, and `role`, `aria-*` and `data-*` are kept. A note's own raw HTML never becomes an `<svg>` - the renderer escapes it as text and the allowlist has no `svg` tag - so this cannot widen what a note may carry.

**This is the one part of the change that lives in a file another change is also editing**, so it is carried as its own patch rather than folded into the rest.

## Consequences

- **The first load did not grow by mermaid.** The route's JavaScript went from 270,439 B to 272,020 B gzip (+1,581 B: the two new modules and the sanitiser allowance), and no chunk on the page contains the library. A note with a diagram fetches 19 chunks, 2,365 KB decoded / 682 KB gzip, once per page.
- **A CSP violation notice is logged once per diagram.** Mermaid builds its diagram in a temporary element in the document, and the `<style>` element it puts there is refused, exactly as the policy says. The app never applies that element: the rules it installs come from the SVG's own copy, which is why the console notice is a notice and not a defect. Removing it would mean allowing inline styles, which option 4 refused.
- **A browser without constructable stylesheets gets the code block.** `supportsAdoptedStyles` is checked before anything is drawn, so an old browser shows the fence rather than a black-on-black diagram. Chrome 73+, Safari 16.4+, Firefox 101+.
- **The first diagram of a kind is drawn twice.** Roughly 30 ms of extra layout on that one block, once per page per stylesheet.
- **Installed sheets accumulate** for as long as the page lives, one per distinct set of rules (that is, per diagram type and theme, plus one for each note that writes its own `classDef`). They are a few kilobytes each and they are the price of drawing without inline styles.
- **Not done, deliberately**: exporting a diagram to PNG, and click actions inside a diagram (strict security level disables them).
