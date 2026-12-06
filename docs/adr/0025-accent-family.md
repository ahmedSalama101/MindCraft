# ADR-0025: The accent wheel is built around the shipped colour, and the shipped colour changed

- Status: accepted, 2026-12-06.
- Date: 2026-12-06
- Relates to: ADR-0012 amendment 1 (the settings record and its mirror), the design direction chosen on 2026-12-06 (workspace: warm canvas, white sheets, one saturated blue), `lib/accent.ts`, `app/globals.css`.
- Does not change: the three-token split (a fill, the text on it, the hue as text), the settings mirror, or the picker's UI.

## Context

The accent has always been a hue the person picks, turned into three tokens by `lib/accent.ts`: a fill, the text that sits on the fill, and the hue used as text on the page. The maths pinned the fill at one saturation and one HSL lightness - 57.8 and 63.7 - measured off Signal Lime `#c5d86d`, so that any hue someone picked looked like it belonged to the same family as the shipped accent.

That pin cannot express the direction's blue. At 57.8 / 63.7, hue 227 comes out as `#6D84D8`, a periwinkle: HSL lightness is not perceptual, so the same HSL lightness is a deep blue and a glowing yellow, and a single pin lands somewhere different in each band. The product's own colour would then be a colour its own picker could not produce, which is incoherent for a colour picker in the same way a font menu that cannot set the app's font would be.

Two further facts, both measured:

- A flat re-pin to the blue's own values (saturation 100, lightness 59.2) reproduces the blue exactly and makes every other hue neon. Hue 70 at 100% saturation is `#DCFF2F`; green and cyan are worse.
- A constant *perceptual* lightness and chroma (OKLab, the space CSS `oklch()` uses) is the textbook answer and produces a dull wheel: yellow becomes olive `#677D00`, orange becomes brown `#9B6500`. It is what "the same colour in a different hue" means literally and it is not a palette anyone would choose.

## Options considered

1. **Keep the old pin and accept the periwinkle.** Rejected: the shell would ship a blue that is visibly not the blue in the design, which is the whole point of the change.
2. **Re-pin flat to the blue's saturation and lightness.** Rejected: the far side of the wheel becomes neon, and the hues people pick when they are *not* picking the brand colour are the ones that suffer most.
3. **Constant perceptual lightness and chroma.** Rejected as a product choice, kept as a bound: it is why the lightness ceiling exists below.
4. **Saturation falls away from the brand's hue, with a perceptual ceiling on lightness and chroma.** Chosen. It is the only model measured that reproduces the brand exactly, keeps the far side of the wheel dusty rather than neon, and leaves lime within a shade of the colour the app already shipped (`#B3CC34` against `#C5D86D`).

## Decision

### The wheel

`lib/accent.ts` builds a fill from three rules, all of them in code and all of them held by a test that sweeps every half degree from 0 to 360:

- **Saturation falls away from the brand hue.** `s = 100 - 45 * (distance / 180) ^ 0.85`, where distance is the shortest arc from `BRAND_HUE = 227.3`. Full strength at the brand, 55 at the far side.
- **Lightness ceiling at 0.80 in OKLab.** HSL lightness starts at the brand's 59.2 and is lowered, by bisection, only as far as the ceiling requires. This is what stops the yellow-green band from reading as a warning colour.
- **Chroma ceiling at the brand's own chroma.** Neighbouring hues can sit a shade above the brand's chroma at the same saturation, so saturation is lowered until the fill is under it. The rule is a guarantee, not an approximation.

### The text on the fill

The fill moves away from its own text colour rather than the text flipping. If neither ink nor paper reaches 4.5:1 on the plain fill, the winner is kept and the fill is walked away from it: a light fill gets lighter until dark text passes, a dark fill gets deeper until white passes. The purple at hue 280 used to land at 4.29 with white; it now lands at `#B137EE`, 4.52 with white, which is invisible to the eye. Two controls in the same row with different text colours would not be.

The hue as text is unchanged in method: walk lightness away from the page background to the first step that reaches 4.5:1.

### The brand

`BRAND = #2F5BFF`, `BRAND_HUE = 227.3`. The record stores the hue to a tenth of a degree (`lib/settings.ts`, the `quantise` argument to the number validator) so the brand survives a round trip through the device: the whole-number rounder would have stored 227 and painted `#2F5CFF`.

### The migration, and what it costs

`SETTINGS_SCHEMA_VERSION` goes from 2 to 3. A record written by version 1 or 2 whose `accentHue` is exactly 70 is holding the *old shipped default* - 70 is what every device that never touched the slider carries - so it moves to the new default, 227.3.

**A hue of 70 that someone deliberately chose is indistinguishable from that default and is lost.** The record stores the hue and nothing about whether it was chosen, so no versioned step can tell them apart. This is written down rather than papered over because it is the one thing this change takes away: a saved colour, on a device whose owner asked for the look of the app to change.

The alternative - the new default applies only to records created after this build, and every existing device keeps lime until its owner moves the slider - was rejected. The first thing the person would see after being told the redesign landed is their own screen still in the old colour, which reads as the redesign not working.

### What moves, and what does not

Blue now: filled buttons, links and wikilinks, tags inside a note, the focus ring, the checkbox tick, code keywords, the selected graph node, the active navigation item.

Not blue, and not derived from the hue at all: the sidebar's tag colours, the graph's other nodes (the fixed lilac `--accent-2`), leaves, edges, and the status colours behind strings, numbers and types in code. No semantic colour in the app is derived from the accent hue, which is why this change reaches only the accent itself.

## Consequences

- The default accent on a fresh install, and on every device that never chose one, is the direction's blue. `app/globals.css` carries the same three values as the pre-hydration default so the first frame is already the right colour.
- Anyone who chose a hue sees it at the new family's saturation and lightness: more saturated near the blue, dustier at the far side. A chosen hue is not lost, only repainted.
- `lib/accent.test.ts` is rewritten around the model rather than around the lime: the brand round trip, the two ceilings, the text-on-fill rule, and the four 4.5:1 guarantees are the tests now.
- The old lime `#C5D86D` is no longer produced by the wheel; hue 70 now yields `#B3CC34`. The difference is small enough that nobody who had lime will notice it as a change of colour.
