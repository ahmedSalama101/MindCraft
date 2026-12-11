/** A folder's colour, in one place.
 *
 *  A folder is a hue (0-359), not a hex: the person owns the hue, the interface owns saturation and
 *  lightness, so a colour chosen in light mode cannot turn unreadable in dark mode. The hue is stored in
 *  `settings.folderHues` when someone changes it, and derived from the folder's name when they have not,
 *  so a folder is never uncoloured and an old notebook opens with every colour it had before the map
 *  existed.
 *
 *  ONE VALUE, THREE PLACES. The dot on the folder's section header, the tab on the open note's edge and the
 *  node in the graph all call `resolveFolderHue`. The graph does not have a colour of its own and must not
 *  grow one: when node colour is read from anywhere but here, a folder stops having an identity and starts
 *  having two.
 */

/** The hues a folder may not be given by its name: the danger red and the success green, and the band
 *  around each. A folder that happened to land there looked like a warning rather than a place. The
 *  picker is deliberately NOT filtered by this: if a person chooses red for a folder, that is their
 *  choice and the interface should not argue with it. */
const RESERVED_HUES: [number, number][] = [[350, 22], [108, 148]];

/** The colour a name gives a folder that has never been given one. Same name, same hue, on every device
 *  and after a reload, because it is derived rather than stored. */
export function deriveFolderHue(name: string): number {
  let h = 0;
  for (let i = 0; i < name.length; i++) h = (h * 31 + name.charCodeAt(i)) % 360;
  const reserved = RESERVED_HUES.some(([from, to]) => (from <= to ? h >= from && h <= to : h >= from || h <= to));
  return reserved ? (h + 48) % 360 : h;
}

/** The hue to paint a folder with: what the person set, or what its name gives it. A folder given a colour of
 *  its own from the picker has no single hue, so this answers with the one its name would have given it and the
 *  colour itself comes from `folderColor`. */
export function resolveFolderHue(name: string, stored: Record<string, number | string> | undefined): number {
  const set = stored?.[name];
  return typeof set === "number" && Number.isFinite(set) ? set : deriveFolderHue(name);
}

/** The colour somebody chose for a folder, when they chose one rather than a hue. */
export function chosenFolderColour(name: string, stored: Record<string, number | string> | undefined): string | null {
  const set = stored?.[name];
  return typeof set === "string" && /^#[0-9a-f]{6}$/i.test(set) ? set : null;
}

/** The one colour string the three places share. Saturation and lightness are the interface's, so a hue
 *  picked anywhere in the wheel lands on a colour that reads on both themes. */
export function folderColor(name: string, stored: Record<string, number | string> | undefined): string {
  return chosenFolderColour(name, stored) ?? `hsl(${resolveFolderHue(name, stored)} 62% 52%)`;
}
