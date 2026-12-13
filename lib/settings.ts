/** The device's preferences: one record, validated on every read, with a small synchronous mirror for the
 *  values that have to be right in the first frame.
 *
 *  ADR-0012 amendment 1 is the decision, and two of its sentences shape everything here:
 *
 *  - a preference may never damage a note, so preferences live in their own store and their own record.
 *    A corrupt preference opens the app on defaults and says so; it does not stop the app from opening;
 *  - a preference that arrives one frame late is a flash of the wrong colour, and a theme that arrives
 *    one frame late is a bug, so the paint-critical values are mirrored into localStorage and the boot
 *    script reads the mirror. The record in IndexedDB is the source of truth; the mirror is rewritten
 *    from it on every load, so the mirror can never be the only home of a value.
 */
import { accentTokens } from "./accent";
import { BINDINGS, REBINDABLE, bindingProblem, effectiveBindings, parseBinding } from "./commands/keymap";
import { deleteRecord, readRecord, updateRecord, SETTINGS_STORE } from "./store";

export const SETTINGS_KEY = "prefs";
/** The record's own version, so a future field can be added without guessing what an older record meant.
 *
 *  Version 4 added `folderHues`: a folder's colour, keyed by its name, because settings already travel in
 *  the backup. Version 5 adds `currentSpaceId` (ADR-0024): the space the device had open. It is a
 *  preference about this device's use, not about a notebook, so it lives here with the theme rather than in
 *  a space. A version 4 record reads as one with no space chosen, which resolves to the first live space.
 *  Version 6 adds `graph`: the three layout numbers worth tuning by hand and two drawing choices. A version
 *  5 record reads as one that never changed them, which is exactly the graph it had.
 */
export const SETTINGS_SCHEMA_VERSION = 8;
/** The synchronous mirror the boot script reads. Only the paint-critical values go in it. */
export const MIRROR_KEY = "mindcraft:prefs";

export type ThemeMode = "dark" | "light" | "system";
export type MonoChoice = "system" | "serif" | "sans";

export type Settings = {
  schemaVersion: number;
  /** Bumped on every write. Two tabs changing different preferences must not overwrite each other's whole
   *  document, and the transaction plus this number is how that is noticed. */
  rev: number;
  /** The space the device had open, as its id. Empty on a device that has never chosen one, which resolves
   *  to the first live space: a preference is never a reason to refuse a notebook (ADR-0024). */
  currentSpaceId: string;
  theme: ThemeMode;
  /** 0-360. The accent tokens are derived from it, so one number changes the whole palette. */
  accentHue: number;
  /** Pixels, both of them: the interface text and the editor text are read at different distances. */
  uiFontSize: number;
  editorFontSize: number;
  /** The readable line length in pixels. Wider is not better on a phone. */
  lineWidth: number;
  mono: MonoChoice;
  /** Command id -> binding, for the bindings the person changed. Anything absent keeps its default. */
  hotkeys: Record<string, string>;
  /** Folder name -> hue (0-359), for the folders whose colour the person set. Anything absent derives its
   *  hue from the folder's name, so a folder is never uncoloured and this map stays empty until someone
   *  changes something. It lives in settings rather than in the notebook because settings already travel
   *  in the backup, so a colour survives export and import without changing the backup format. */
  /** A folder's colour: a hue from an older build, or a colour somebody chose (`#rrggbb`). */
  folderHues: Record<string, number | string>;
  editor: {
    /** How the note is shown: live (blocks rendered, the caret's block in source), edit (the whole note in
     *  one textarea), read (rendered, not editable). Live is the default for a fresh install, and the value
     *  is stored so the mode a person picked is the mode they come back to. */
    mode: "live" | "edit" | "read";
    spellcheck: boolean;
    toolbar: boolean;
    findMatchCase: boolean;
    findWholeWord: boolean;
    backlinks: boolean;
    outline: boolean;
  };
  features: {
    graphLabels: boolean;
    suggestions: boolean;
  };
  /** The graph's own numbers. They live here for the same reason the folder colours do: settings travel in
   *  the backup, so the picture he tuned is the picture he gets back after an import. */
  graph: {
    /** How hard nodes push each other apart, how far a link holds them, and how hard the whole picture pulls
     *  toward the middle. Three sliders, because those are the three that change what the picture is; the
     *  rest stay constants rather than a settings screen nobody reads. */
    forces: { repel: number; link: number; centre: number };
    /** An arrowhead on each link, for reading direction where a note links to another. */
    arrows: boolean;
    /** The zoom percentage below which labels stop being drawn: at 45 a small graph labels everything and a
     *  large one only its hubs. */
    labelZoom: number;
    /** Which colour a node takes: the note's own (then its folder's when it has none), its folder, or its first
     *  tag. His choice, with note colour as the default - tag colour is an option, not the way the graph is. */
    colourBy: "note" | "folder" | "tag";
    /** Colour groups, in the order they are tried. The first match decides; a colour set on a note by hand
     *  still wins over all of them. Empty by default, so a graph is coloured exactly as it was until someone
     *  writes a rule. */
    groups: { kind: "tag" | "folder"; value: string; hue: number }[];
    /** Which solver moves the layout. `ours` is the one the graph has always used; `d3` is d3-force's
     *  arithmetic in our pixels. Stored so the choice survives a reload, and it lives in settings for the same
     *  reason the forces do: settings travel in the backup. */
    solver: "ours" | "d3";
  };
};

export const DEFAULT_SETTINGS: Settings = {
  schemaVersion: SETTINGS_SCHEMA_VERSION,
  rev: 0,
  currentSpaceId: "",
  theme: "dark",
  accentHue: 227.3,
  uiFontSize: 15,
  editorFontSize: 16,
  lineWidth: 720,
  mono: "system",
  hotkeys: {},
  folderHues: {},
  editor: {
    mode: "live",
    spellcheck: true,
    toolbar: true,
    findMatchCase: false,
    findWholeWord: false,
    backlinks: true,
    outline: true,
  },
  features: {
    graphLabels: true,
    suggestions: true,
  },
  graph: {
    forces: { repel: 1800, link: 90, centre: 0.004 },
    arrows: false,
    labelZoom: 45,
    colourBy: "note",
    groups: [],
    solver: "ours",
  },
};

export type SettingsProblem = { field: string; message: string };
export type ValidatedSettings = { settings: Settings; problems: SettingsProblem[] };

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);

/** A number inside a range, or the default with a sentence saying what was wrong. `quantise` is how the
 *  field's own precision is expressed: whole numbers by default, tenths for the accent hue, whose brand value
 *  is 227.3 and has to survive a round trip through the record. */
const number = (
  raw: unknown,
  field: string,
  fallback: number,
  min: number,
  max: number,
  problems: SettingsProblem[],
  quantise: (value: number) => number = Math.round,
): number => {
  if (raw === undefined) return fallback;
  if (typeof raw !== "number" || !Number.isFinite(raw)) {
    problems.push({ field, message: `was not a number, so ${fallback} is being used` });
    return fallback;
  }
  const within = Math.min(max, Math.max(min, raw));
  const clamped = quantise(within);
  if (within !== raw) problems.push({ field, message: `${raw} is outside ${min}-${max}, so ${clamped} is being used` });
  return clamped;
};

const boolean = (raw: unknown, field: string, fallback: boolean, problems: SettingsProblem[]): boolean => {
  if (raw === undefined) return fallback;
  if (typeof raw !== "boolean") {
    problems.push({ field, message: `was not on or off, so ${fallback ? "on" : "off"} is being used` });
    return fallback;
  }
  return raw;
};

const oneOf = <T extends string>(
  raw: unknown,
  field: string,
  fallback: T,
  allowed: readonly T[],
  problems: SettingsProblem[],
): T => {
  if (raw === undefined) return fallback;
  if (typeof raw !== "string" || !allowed.includes(raw as T)) {
    problems.push({ field, message: `was not one of ${allowed.join(", ")}, so ${fallback} is being used` });
    return fallback;
  }
  return raw as T;
};

/** The space the record points at. Any string is kept: whether it names a space this device still has is
 *  the index's question, and an id that no longer exists opens the first live space (lib/spaces.ts). A
 *  value that is not a string is not an id, so the record opens the first space and says why. */
const spaceId = (raw: unknown, problems: SettingsProblem[]): string => {
  if (raw === undefined) return "";
  if (typeof raw !== "string") {
    problems.push({ field: "currentSpaceId", message: "was not a space id, so the first space is opened" });
    return "";
  }
  const id = raw.trim();
  if (id.length > 100 || /[\u0000-\u001f]/.test(id)) {
    problems.push({ field: "currentSpaceId", message: "was not a space id, so the first space is opened" });
    return "";
  }
  return id;
};

/** The accent hue an older record is holding, as the value the upgrade writes for it. Both rules are about
 *  the *shipped default* of their time, not about a value somebody chose, because the record does not say
 *  which it is:
 *
 *  Version 1 carried `accentHue: 265` as a placeholder that nothing ever painted with - the app has always
 *  shown the lime at hue 70.5 (#c5d86d). The picker in version 2 makes the field real, so a record still
 *  holding the placeholder keeps the colour it has always shown rather than turning purple on upgrade.
 *
 *  Version 3 moves the accent family to the direction's blue (ADR-0025). A record written by version 1 or 2
 *  that still holds hue 70 is holding the *old shipped default*, which is what every device that never
 *  touched the slider carries, so it moves to the new default with the rest of the brand.
 *
 *  It cannot be told apart from someone who deliberately picked that lime: the record stores the hue and
 *  nothing about whether it was chosen, so a chosen 70 is lost here too. That is the accepted cost of the
 *  change, and it is written down rather than papered over.
 *
 *  Used by the reader *and* by the migration, so the colour the app paints and the colour the upgrade
 *  writes cannot drift apart. */
/** A record written before live preview existed stored `editor.mode: "edit"` for what is now Source. Live is
 *  the default now, so an untouched "edit" is moved to "live" once, on the upgrade. A person who picks Source
 *  after that writes "edit" against the new version and it is kept: the migration is keyed on the version, so
 *  it never runs twice. "read" and "live" are what they say and are left alone. */
function migratedEditorMode(schemaVersion: number, mode: unknown): "live" | undefined {
  if (schemaVersion <= 3 && mode === "edit") return "live";
  return undefined;
}

function migratedAccentHue(schemaVersion: number, accentHue: unknown): number | undefined {
  if (schemaVersion === 1 && accentHue === 265) return DEFAULT_SETTINGS.accentHue;
  if (schemaVersion <= 2 && accentHue === 70) return DEFAULT_SETTINGS.accentHue;
  return undefined;
}

/** Turns anything that was stored into a settings record that is safe to run the app on.
 *
 *  Every field is checked, a missing field takes its default, an unknown key is dropped, and every repair
 *  is reported in words the Settings screen can show. Nothing here throws: a preference is never a reason
 *  for the app not to open. */
export function validateSettings(raw: unknown): ValidatedSettings {
  const problems: SettingsProblem[] = [];
  const defaults = DEFAULT_SETTINGS;
  if (!isObject(raw)) {
    if (raw !== undefined && raw !== null) problems.push({ field: "settings", message: "was not a settings record, so the defaults are being used" });
    return { settings: { ...defaults, hotkeys: {}, folderHues: {}, editor: { ...defaults.editor }, features: { ...defaults.features }, graph: { ...defaults.graph, forces: { ...defaults.graph.forces } } }, problems };
  }

  const known = new Set(["schemaVersion", "rev", "currentSpaceId", "theme", "accentHue", "uiFontSize", "editorFontSize", "lineWidth", "mono", "hotkeys", "folderHues", "editor", "features", "graph"]);
  for (const key of Object.keys(raw)) {
    if (!known.has(key)) problems.push({ field: key, message: "is not a preference this version knows, so it was dropped" });
  }

  // A colour the person set for a folder. An entry that is not a hue is dropped and said out loud, and the
  // folder falls back to the colour its name gives it, which is what it had before this map existed.
  const folderHues: Record<string, number | string> = {};
  if (raw.folderHues !== undefined) {
    if (!isObject(raw.folderHues)) {
      problems.push({ field: "folderHues", message: "was not a set of folder colours, so every folder keeps the colour its name gives it" });
    } else {
      for (const [name, hue] of Object.entries(raw.folderHues)) {
        if (typeof hue === "number" && Number.isFinite(hue) && hue >= 0 && hue <= 359) {
          folderHues[name] = Math.round(hue);
          continue;
        }
        // A colour somebody chose with the picker is kept as chosen; anything else is not a colour.
        if (typeof hue === "string" && /^#[0-9a-f]{6}$/i.test(hue.trim())) {
          folderHues[name] = hue.trim().toLowerCase();
          continue;
        }
        problems.push({ field: `folderHues.${name}`, message: "was not a colour this version understands, so that folder keeps the colour its name gives it" });
      }
    }
  }

  // The graph's numbers. Each one is clamped to a range the layout stays usable inside, and a number outside
  // it is repaired rather than obeyed: a repel of zero is a picture with every node on top of every other.
  const graphRaw = isObject(raw.graph) ? raw.graph : {};
  if (raw.graph !== undefined && !isObject(raw.graph)) problems.push({ field: "graph", message: "was not a set of graph settings, so the defaults are being used" });
  const forcesRaw = isObject(graphRaw.forces) ? graphRaw.forces : {};
  if (graphRaw.forces !== undefined && !isObject(graphRaw.forces)) problems.push({ field: "graph.forces", message: "was not a set of forces, so the defaults are being used" });

  // Colour groups. A rule this version cannot use is dropped and said out loud rather than guessed at, and the
  // order is kept exactly as written, because the order is the rule.
  const groupsRaw = graphRaw.groups;
  const groups: { kind: "tag" | "folder"; value: string; hue: number }[] = [];
  if (groupsRaw !== undefined && !Array.isArray(groupsRaw)) {
    problems.push({ field: "graph.groups", message: "was not a list of colour groups, so the graph is coloured as it was" });
  } else if (Array.isArray(groupsRaw)) {
    groupsRaw.forEach((raw, i) => {
      if (!isObject(raw)) {
        problems.push({ field: `graph.groups.${i}`, message: "was not a colour group, so it was dropped" });
        return;
      }
      const kind = raw.kind === "tag" || raw.kind === "folder" ? raw.kind : null;
      const value = typeof raw.value === "string" ? raw.value.trim().replace(/^#/, "") : "";
      if (!kind || !value) {
        problems.push({ field: `graph.groups.${i}`, message: "had no tag or folder to match, so it was dropped" });
        return;
      }
      const hue = number(raw.hue, `graph.groups.${i}.hue`, 0, 0, 359, problems);
      groups.push({ kind, value, hue });
    });
  }

  // Which layout solver. A value this version does not know is repaired to the tuned one and said out loud,
  // rather than silently switching the picture to something else.
  const solverRaw = graphRaw.solver;
  const solver: Settings["graph"]["solver"] = solverRaw === "d3" || solverRaw === "ours" ? solverRaw : defaults.graph.solver;
  if (solverRaw !== undefined && solver !== solverRaw) {
    problems.push({ field: "graph.solver", message: "was not a layout this version knows, so the tuned one is in force" });
  }

  const editorRaw = isObject(raw.editor) ? raw.editor : {};
  if (raw.editor !== undefined && !isObject(raw.editor)) problems.push({ field: "editor", message: "was not a set of editor defaults, so the defaults are being used" });
  const featuresRaw = isObject(raw.features) ? raw.features : {};
  if (raw.features !== undefined && !isObject(raw.features)) problems.push({ field: "features", message: "was not a set of feature toggles, so the defaults are being used" });

  const hotkeys: Record<string, string> = {};
  if (raw.hotkeys !== undefined) {
    if (!isObject(raw.hotkeys)) {
      problems.push({ field: "hotkeys", message: "was not a set of bindings, so the defaults are being used" });
    } else {
      for (const [command, binding] of Object.entries(raw.hotkeys)) {
        if (typeof binding !== "string" || !binding.trim()) {
          problems.push({ field: `hotkeys.${command}`, message: "was not a key binding, so it was dropped" });
          continue;
        }
        if (parseBinding(binding.trim()) === null) {
          problems.push({ field: `hotkeys.${command}`, message: "was not a key combination this version understands, so it was dropped" });
          continue;
        }
        hotkeys[command] = binding.trim();
      }
      // A combination can be readable and still not allowed: Esc, a bare key, a copy chord, or one that
      // another command already has. The app would ignore it, so it is dropped here and said out loud, in
      // the same order the keymap applies overrides, or the value would stay on disk with no sign of it.
      let table = BINDINGS;
      for (const { command } of REBINDABLE) {
        const raw = hotkeys[command];
        if (raw === undefined) continue;
        const why = bindingProblem(command, parseBinding(raw)!, table);
        if (why) {
          problems.push({ field: `hotkeys.${command}`, message: `was not allowed, so it was dropped. ${why}` });
          delete hotkeys[command];
        } else {
          table = effectiveBindings({ [command]: raw }, table);
        }
      }
      // Known commands that have no handler to rebind (save, bold, italic, Esc) get the same treatment.
      const known = new Set(BINDINGS.map((b) => b.command));
      for (const command of Object.keys(hotkeys)) {
        if (known.has(command) && !REBINDABLE.some((r) => r.command === command)) {
          problems.push({ field: `hotkeys.${command}`, message: "was not allowed, so it was dropped. That command cannot be rebound." });
          delete hotkeys[command];
        }
      }
    }
  }

  const schemaVersion = number(raw.schemaVersion, "schemaVersion", SETTINGS_SCHEMA_VERSION, 0, Number.MAX_SAFE_INTEGER, problems);
  if (schemaVersion > SETTINGS_SCHEMA_VERSION) {
    problems.push({ field: "schemaVersion", message: `was written by a version this build does not know (${schemaVersion}), so the defaults are being used` });
  }
  const migratedHue = migratedAccentHue(schemaVersion, raw.accentHue);
  const migratedMode = migratedEditorMode(schemaVersion, editorRaw.mode);

  return {
    settings: {
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      rev: number(raw.rev, "rev", 0, 0, Number.MAX_SAFE_INTEGER, problems),
      currentSpaceId: spaceId(raw.currentSpaceId, problems),
      theme: oneOf(raw.theme, "theme", defaults.theme, ["dark", "light", "system"] as const, problems),
      accentHue: migratedHue ?? number(raw.accentHue, "accentHue", defaults.accentHue, 0, 360, problems, (v) => Math.round(v * 10) / 10),
      uiFontSize: number(raw.uiFontSize, "uiFontSize", defaults.uiFontSize, 12, 20, problems),
      editorFontSize: number(raw.editorFontSize, "editorFontSize", defaults.editorFontSize, 12, 24, problems),
      lineWidth: number(raw.lineWidth, "lineWidth", defaults.lineWidth, 480, 1200, problems),
      mono: oneOf(raw.mono, "mono", defaults.mono, ["system", "serif", "sans"] as const, problems),
      hotkeys,
      folderHues,
      editor: {
        mode: migratedMode ?? oneOf(editorRaw.mode, "editor.mode", defaults.editor.mode, ["live", "edit", "read"] as const, problems),
        spellcheck: boolean(editorRaw.spellcheck, "editor.spellcheck", defaults.editor.spellcheck, problems),
        toolbar: boolean(editorRaw.toolbar, "editor.toolbar", defaults.editor.toolbar, problems),
        findMatchCase: boolean(editorRaw.findMatchCase, "editor.findMatchCase", defaults.editor.findMatchCase, problems),
        findWholeWord: boolean(editorRaw.findWholeWord, "editor.findWholeWord", defaults.editor.findWholeWord, problems),
        backlinks: boolean(editorRaw.backlinks, "editor.backlinks", defaults.editor.backlinks, problems),
        outline: boolean(editorRaw.outline, "editor.outline", defaults.editor.outline, problems),
      },
      features: {
        graphLabels: boolean(featuresRaw.graphLabels, "features.graphLabels", defaults.features.graphLabels, problems),
        suggestions: boolean(featuresRaw.suggestions, "features.suggestions", defaults.features.suggestions, problems),
      },
      graph: {
        forces: {
          repel: number(forcesRaw.repel, "graph.forces.repel", defaults.graph.forces.repel, 400, 6000, problems),
          link: number(forcesRaw.link, "graph.forces.link", defaults.graph.forces.link, 40, 200, problems),
          centre: number(forcesRaw.centre, "graph.forces.centre", defaults.graph.forces.centre, 0, 0.02, problems, (v) => Math.round(v * 10000) / 10000),
        },
        arrows: boolean(graphRaw.arrows, "graph.arrows", defaults.graph.arrows, problems),
        labelZoom: number(graphRaw.labelZoom, "graph.labelZoom", defaults.graph.labelZoom, 20, 100, problems),
        // A colour source that is not one of the three is not a colour source: the default is used and the
        // record says so, rather than the graph silently drawing notes in a colour nobody chose.
        colourBy: graphRaw.colourBy === "folder" || graphRaw.colourBy === "tag" ? graphRaw.colourBy : defaults.graph.colourBy,
        groups,
        solver,
      },
    },
    problems,
  };
}

/** What a failed compare-and-set means: someone else wrote the record between this tab reading it and
 *  writing it back. */
export class SettingsConflict extends Error {
  constructor() {
    super("The preferences were changed in another tab, so this change was not saved. Reload to see them.");
  }
}

/** The record as stored, validated. `found` is false when there is no record yet, which is not a problem:
 *  a device that has never changed a preference starts on the defaults. */
export async function readSettings(): Promise<{ settings: Settings; problems: SettingsProblem[]; found: boolean; stale: boolean; raw: unknown }> {
  const raw = await readRecord<unknown>(SETTINGS_STORE, SETTINGS_KEY);
  const found = raw !== null && raw !== undefined;
  const { settings, problems } = validateSettings(raw ?? undefined);
  // `stale` is a record written by an older schema: validateSettings has migrated it in memory, and the
  // stored copy still says the old version until something writes it back.
  const stale = found && isObject(raw) && typeof raw.schemaVersion === "number" && raw.schemaVersion < SETTINGS_SCHEMA_VERSION;
  return { settings, problems, found, stale, raw };
}

/** Reads the record and, when it was written by an older schema, writes the migrated copy back, so the
 *  migration happens once on disk and not on every load. If the write fails the migrated values are still
 *  returned, and `persistError` carries the failure so the caller can say the upgrade is not saved yet. A
 *  record that another tab has already moved on is left alone: that write was the newer one. */
export async function readAndMigrateSettings(): Promise<{ settings: Settings; problems: SettingsProblem[]; found: boolean; persistError?: unknown }> {
  const read = await readSettings();
  if (!read.stale) return read;
  try {
    // The record written back is the one that was *read*, with only the version and the migrated hue
    // replaced - never the validated settings. validateSettings repairs a record in memory (a shortcut it
    // cannot allow, a number out of range, an unknown key), and those repairs are meant to stay repairs:
    // the Settings screen shows a row explaining why the default is in force, and the stored value stays
    // until the person clears it. Writing the validated copy here would launder every repair into the
    // record on upgrade, so an unusable shortcut would vanish on the first load of the new version and
    // nobody would ever see the row that explains it.
    await writeMigratedRecord(migratedRecord(read.raw as Record<string, unknown>), read.settings.rev);
    return { settings: read.settings, problems: read.problems, found: true };
  } catch (err) {
    if (err instanceof SettingsConflict) return { ...(await readSettings()), persistError: undefined };
    return { settings: read.settings, problems: read.problems, found: true, persistError: err };
  }
}

/** The stored record an upgrade writes: the one that was read, with the schema version moved to this
 *  build's and the accent hue replaced when the upgrade moves it. Nothing else is touched, so every other
 *  value stays exactly as the person left it, including the ones the reader repairs in memory. */
function migratedRecord(raw: Record<string, unknown>): Record<string, unknown> {
  const from = typeof raw.schemaVersion === "number" ? raw.schemaVersion : 0;
  const next: Record<string, unknown> = { ...raw, schemaVersion: SETTINGS_SCHEMA_VERSION };
  const hue = migratedAccentHue(from, raw.accentHue);
  if (hue !== undefined) next.accentHue = hue;
  const mode = migratedEditorMode(from, isObject(raw.editor) ? raw.editor.mode : undefined);
  if (mode !== undefined && isObject(raw.editor)) next.editor = { ...raw.editor, mode };
  return next;
}

/** Persists a migrated record without validating it. `writeSettings` runs the whole record through
 *  validateSettings on the way out, which is right for a change the app makes and wrong for a migration:
 *  it would drop the repairs instead of keeping them on disk. The revision compare is the same one, so two
 *  tabs upgrading at once still cannot overwrite each other. */
function writeMigratedRecord(next: Record<string, unknown>, expectedRev: number): Promise<void> {
  return updateRecord<Record<string, unknown>>(SETTINGS_STORE, SETTINGS_KEY, (current) => {
    const { settings } = validateSettings(current ?? undefined);
    if (settings.rev !== expectedRev) throw new SettingsConflict();
    return { ...next, rev: settings.rev + 1 };
  }).then(() => undefined);
}

/** Changes preferences through one transaction: read, change, write, with the revision bumped. Two tabs
 *  changing different preferences both land, because the read and the write are one transaction and the
 *  second one sees the first one's record. */
export function patchSettings(change: (current: Settings) => Partial<Settings>): Promise<Settings> {
  return updateRecord<Settings>(SETTINGS_STORE, SETTINGS_KEY, (current) => {
    const { settings } = validateSettings(current ?? undefined);
    const next = { ...settings, ...change(settings), rev: settings.rev + 1, schemaVersion: SETTINGS_SCHEMA_VERSION };
    // The change is validated like anything else, so a caller cannot write a preference the reader would
    // have to repair later.
    return validateSettings(next).settings;
  });
}

/** Writes a whole record, but only if nobody else has written it since `expectedRev`. The compare happens
 *  inside the transaction, so it cannot be raced. */
export function writeSettings(next: Settings, expectedRev: number): Promise<Settings> {
  return updateRecord<Settings>(SETTINGS_STORE, SETTINGS_KEY, (current) => {
    const { settings } = validateSettings(current ?? undefined);
    if (settings.rev !== expectedRev) throw new SettingsConflict();
    const written = validateSettings({ ...next, rev: settings.rev + 1, schemaVersion: SETTINGS_SCHEMA_VERSION }).settings;
    return written;
  });
}

/** The paint-critical values: what has to be right in the first frame. Hotkeys, toggles and editor
 *  defaults are not here on purpose - they are not worth a synchronous write, and a mirror is only worth
 *  keeping small. */
export type PrefsMirror = {
  theme: ThemeMode;
  resolvedTheme: "dark" | "light";
  accentHue: number;
  /** The three accent tokens, resolved, so the first paint has the chosen colour and not a frame of the
   *  default. Optional in the type because a mirror written by an older build does not have them, and a
   *  missing token is one frame of the shipped lime, which is the default anyway. */
  accent?: string;
  onAccent?: string;
  accentInk?: string;
  uiFontSize: number;
  editorFontSize: number;
  lineWidth: number;
};

/** The theme that is actually painted. `system` follows the device. */
export function resolveTheme(mode: ThemeMode, prefersDark: boolean): "dark" | "light" {
  if (mode === "system") return prefersDark ? "dark" : "light";
  return mode;
}

export function toMirror(settings: Settings, prefersDark = true): PrefsMirror {
  const resolvedTheme = resolveTheme(settings.theme, prefersDark);
  const tokens = accentTokens(settings.accentHue, resolvedTheme);
  return {
    theme: settings.theme,
    resolvedTheme,
    accentHue: settings.accentHue,
    accent: tokens.accent,
    onAccent: tokens.onAccent,
    accentInk: tokens.accentInk,
    uiFontSize: settings.uiFontSize,
    editorFontSize: settings.editorFontSize,
    lineWidth: settings.lineWidth,
  };
}

/** The mirror as the boot script and the app read it. Anything wrong with it returns null: a corrupt
 *  mirror may not stop the app from painting, and the record is the source of truth anyway. */
export function parseMirror(raw: string | null): PrefsMirror | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!isObject(parsed)) return null;
    const theme = parsed.theme;
    if (theme !== "dark" && theme !== "light" && theme !== "system") return null;
    const resolvedTheme = parsed.resolvedTheme;
    if (resolvedTheme !== "dark" && resolvedTheme !== "light") return null;
    const nums = ["accentHue", "uiFontSize", "editorFontSize", "lineWidth"] as const;
    for (const key of nums) if (typeof parsed[key] !== "number" || !Number.isFinite(parsed[key] as number)) return null;
    const hex = (value: unknown) => typeof value === "string" && /^#[0-9a-f]{6}$/i.test(value) ? value : undefined;
    return {
      theme,
      resolvedTheme,
      accentHue: parsed.accentHue as number,
      accent: hex(parsed.accent),
      onAccent: hex(parsed.onAccent),
      accentInk: hex(parsed.accentInk),
      uiFontSize: parsed.uiFontSize as number,
      editorFontSize: parsed.editorFontSize as number,
      lineWidth: parsed.lineWidth as number,
    };
  } catch {
    return null;
  }
}

export function readMirror(): PrefsMirror | null {
  try {
    return parseMirror(localStorage.getItem(MIRROR_KEY));
  } catch {
    return null;
  }
}

/** Rewrites the mirror from the record. Never throws: the record is already saved, and a mirror that
 *  cannot be written is a flash on the next load, not lost data. */
export function writeMirror(mirror: PrefsMirror): void {
  try {
    localStorage.setItem(MIRROR_KEY, JSON.stringify(mirror));
  } catch {
    /* a full or blocked localStorage costs a flash of the default theme, nothing more */
  }
}

/** The values the boot script needs, as a string it can read before the app runs. */
export function mirrorBootValue(mirror: PrefsMirror): string {
  return JSON.stringify(mirror);
}

/** A record built from the mirror, for the one case the mirror is allowed to speak: the record is missing
 *  or unreadable at load. ADR-0012 amendment 1: the mirror's values are used for this session and written
 *  into the record, so a single bad read cannot lose a preference. It goes through the same validation as
 *  anything else, so a mirror that is out of range cannot seed a record the reader would repair later. */
export function settingsFromMirror(mirror: PrefsMirror): Settings {
  return validateSettings({
    theme: mirror.theme,
    accentHue: mirror.accentHue,
    uiFontSize: mirror.uiFontSize,
    editorFontSize: mirror.editorFontSize,
    lineWidth: mirror.lineWidth,
  }).settings;
}

/** Erase-all and the Settings screen's reset both land here: the record goes, and the next read starts
 *  from the defaults. The mirror goes with it, so the next paint is the default one. */
export async function resetSettings(): Promise<void> {
  await deleteRecord(SETTINGS_STORE, SETTINGS_KEY);
  try {
    localStorage.removeItem(MIRROR_KEY);
  } catch {
    /* a blocked localStorage leaves a stale mirror, which the record overwrites on the next load */
  }
}
