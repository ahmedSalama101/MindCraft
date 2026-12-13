import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_SETTINGS,
  MIRROR_KEY,
  SETTINGS_SCHEMA_VERSION,
  type Settings,
  SettingsConflict,
  parseMirror,
  patchSettings,
  readMirror,
  readAndMigrateSettings,
  readSettings,
  resolveTheme,
  toMirror,
  validateSettings,
  writeMirror,
  writeSettings,
} from "./settings";
import { clearDocs, readRecord, updateRecord } from "./store";
import { resetSettings } from "./settings";

beforeEach(async () => {
  await clearDocs();
  // resetSettings clears the record and the mirror, so each case starts from a device that has never
  // changed a preference.
  await resetSettings();
  try {
    localStorage.clear();
  } catch {
    /* no localStorage in this environment */
  }
});

const problemFields = (problems: { field: string }[]) => problems.map((p) => p.field);

describe("a settings record of every bad shape", () => {
  it("runs on the defaults when there is no record at all, and says nothing, because that is not a fault", () => {
    const { settings, problems } = validateSettings(undefined);
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(problems).toEqual([]);
  });

  it("fills a missing field with its default", () => {
    const { settings } = validateSettings({ theme: "light" });
    expect(settings.theme).toBe("light");
    expect(settings.editorFontSize).toBe(DEFAULT_SETTINGS.editorFontSize);
    expect(settings.editor).toEqual(DEFAULT_SETTINGS.editor);
  });

  it("falls back on a wrong type and reports it in words a person can read", () => {
    const { settings, problems } = validateSettings({ uiFontSize: "big", theme: 42, editor: { spellcheck: "yes" } });
    expect(settings.uiFontSize).toBe(DEFAULT_SETTINGS.uiFontSize);
    expect(settings.theme).toBe(DEFAULT_SETTINGS.theme);
    expect(settings.editor.spellcheck).toBe(DEFAULT_SETTINGS.editor.spellcheck);
    expect(problemFields(problems)).toEqual(expect.arrayContaining(["uiFontSize", "theme", "editor.spellcheck"]));
    for (const p of problems) expect(p.message).toMatch(/is being used|was dropped/);
  });

  it("clamps an out-of-range value instead of refusing the record", () => {
    const { settings, problems } = validateSettings({ accentHue: 900, editorFontSize: 2, lineWidth: 5000 });
    expect(settings.accentHue).toBe(360);
    expect(settings.editorFontSize).toBe(12);
    expect(settings.lineWidth).toBe(1200);
    expect(problemFields(problems)).toEqual(["accentHue", "editorFontSize", "lineWidth"]);
  });

  it("drops a key it does not know, and says which", () => {
    const { settings, problems } = validateSettings({ theme: "light", partyMode: true });
    expect(settings).not.toHaveProperty("partyMode");
    expect(problems).toEqual([{ field: "partyMode", message: expect.stringContaining("dropped") }]);
  });

  it("refuses a record written by a version this build does not know", () => {
    const { settings, problems } = validateSettings({ schemaVersion: 99, theme: "light" });
    expect(settings.schemaVersion).toBe(DEFAULT_SETTINGS.schemaVersion);
    expect(problemFields(problems)).toContain("schemaVersion");
  });

  it("drops a hotkey binding that is not a binding, and keeps the ones that are", () => {
    const { settings, problems } = validateSettings({ hotkeys: { "palette.toggle": "Mod+K", "note.new": 7, "note.delete": "  " } });
    expect(settings.hotkeys).toEqual({ "palette.toggle": "Mod+K" });
    expect(problemFields(problems)).toEqual(["hotkeys.note.new", "hotkeys.note.delete"]);
  });

  it("treats a record that is not an object as a record that needs the defaults", () => {
    for (const raw of ["nonsense", 42, [], null]) {
      const { settings, problems } = validateSettings(raw);
      expect(settings).toEqual(DEFAULT_SETTINGS);
      if (raw !== null) expect(problems.length).toBeGreaterThan(0);
    }
  });
});

describe("the record in IndexedDB", () => {
  it("reads as the defaults, not as an error, on a device that has never had preferences", async () => {
    const { settings, problems, found } = await readSettings();
    expect(found).toBe(false);
    expect(settings).toEqual(DEFAULT_SETTINGS);
    expect(problems).toEqual([]);
  });

  it("round-trips every field and bumps the revision", async () => {
    const next: Settings = { ...DEFAULT_SETTINGS, theme: "light", accentHue: 12, uiFontSize: 17, mono: "serif", hotkeys: { "palette.toggle": "Mod+J" } };
    const written = await writeSettings(next, 0);
    expect(written.rev).toBe(1);
    const { settings } = await readSettings();
    expect(settings.theme).toBe("light");
    expect(settings.accentHue).toBe(12);
    expect(settings.uiFontSize).toBe(17);
    expect(settings.mono).toBe("serif");
    expect(settings.hotkeys).toEqual({ "palette.toggle": "Mod+J" });
    expect(settings.rev).toBe(1);
  });

  it("lets two tabs change different preferences and keeps both", async () => {
    await writeSettings(DEFAULT_SETTINGS, 0);
    // Two changes, each of which reads the record inside its own transaction.
    await patchSettings(() => ({ accentHue: 200 }));
    await patchSettings(() => ({ editorFontSize: 20 }));
    const { settings } = await readSettings();
    expect(settings.accentHue, "the first tab's change survives the second tab's write").toBe(200);
    expect(settings.editorFontSize).toBe(20);
    expect(settings.rev, "one revision per write: the initial one and the two changes").toBe(3);
  });

  it("refuses a whole-record write built on a revision that has moved on", async () => {
    await writeSettings(DEFAULT_SETTINGS, 0);
    const stale: Settings = { ...DEFAULT_SETTINGS, theme: "light", rev: 0 };
    await expect(writeSettings(stale, 0)).rejects.toBeInstanceOf(SettingsConflict);
    // and the record it would have overwritten is untouched
    expect((await readSettings()).settings.theme).toBe(DEFAULT_SETTINGS.theme);
  });

  it("validates what a caller writes, so nothing it would have to repair later can be stored", async () => {
    const wild = { ...DEFAULT_SETTINGS, accentHue: 5000, uiFontSize: "huge" } as unknown as Settings;
    const written = await writeSettings(wild, 0);
    expect(written.accentHue).toBe(360);
    expect(written.uiFontSize).toBe(DEFAULT_SETTINGS.uiFontSize);
  });
});

describe("the pre-paint mirror", () => {
  it("holds only the paint-critical values", () => {
    const mirror = toMirror({ ...DEFAULT_SETTINGS, hotkeys: { "note.new": "Mod+N" } });
    expect(Object.keys(mirror).sort()).toEqual(["accent", "accentHue", "accentInk", "editorFontSize", "lineWidth", "onAccent", "resolvedTheme", "theme", "uiFontSize"]);
  });

  it("carries the resolved accent tokens, so the first frame has the chosen colour", () => {
    const mirror = toMirror({ ...DEFAULT_SETTINGS, accentHue: 200 }, true);
    for (const v of [mirror.accent, mirror.onAccent, mirror.accentInk]) expect(v).toMatch(/^#[0-9a-f]{6}$/);
    const round = parseMirror(JSON.stringify(mirror));
    expect(round?.accent).toBe(mirror.accent);
  });

  it("drops an accent token that is not a hex colour instead of painting with it", () => {
    const mirror = toMirror(DEFAULT_SETTINGS, true);
    const parsed = parseMirror(JSON.stringify({ ...mirror, accent: "red; background:url(x)" }));
    expect(parsed).not.toBeNull();
    expect(parsed?.accent).toBeUndefined();
  });

  it("keeps the shipped colour when a version 1 record still holds the 265 placeholder", () => {
    const { settings } = validateSettings({ schemaVersion: 1, accentHue: 265 });
    expect(settings.accentHue).toBe(DEFAULT_SETTINGS.accentHue);
    const chosen = validateSettings({ schemaVersion: 2, accentHue: 265 });
    expect(chosen.settings.accentHue).toBe(265);
  });

  it("moves a record still holding the old shipped default to the new one, and leaves a real choice alone", () => {
    // The accent family changed with the design (ADR-0025). 70 was the default every device carried, so a
    // record at 70 written by version 2 moves to the new default. Anything else is a choice and stays.
    expect(validateSettings({ schemaVersion: 2, accentHue: 70 }).settings.accentHue).toBe(DEFAULT_SETTINGS.accentHue);
    expect(validateSettings({ schemaVersion: 3, accentHue: 70 }).settings.accentHue).toBe(70);
    expect(validateSettings({ schemaVersion: 2, accentHue: 200 }).settings.accentHue).toBe(200);
  });

  it("resolves `system` against the device, and keeps a chosen theme as it is", () => {
    expect(resolveTheme("system", true)).toBe("dark");
    expect(resolveTheme("system", false)).toBe("light");
    expect(resolveTheme("light", true)).toBe("light");
    expect(resolveTheme("dark", false)).toBe("dark");
  });

  it("survives being corrupt or absent, because a mirror may never stop the app from painting", () => {
    expect(parseMirror(null)).toBeNull();
    expect(parseMirror("{not json")).toBeNull();
    expect(parseMirror(JSON.stringify({ theme: "purple" }))).toBeNull();
    expect(parseMirror(JSON.stringify({ theme: "dark", resolvedTheme: "dark", accentHue: "x" }))).toBeNull();
  });

  it("is rewritten from the record, so a stale mirror never wins", async () => {
    // A mirror left over from an older session, with a different theme and a different accent.
    writeMirror({ theme: "light", resolvedTheme: "light", accentHue: 10, uiFontSize: 12, editorFontSize: 12, lineWidth: 480 });
    await writeSettings({ ...DEFAULT_SETTINGS, theme: "dark", accentHue: 300 }, 0);
    const { settings } = await readSettings();
    writeMirror(toMirror(settings, true));
    const mirror = readMirror();
    expect(mirror?.theme).toBe("dark");
    expect(mirror?.accentHue).toBe(300);
    expect(mirror?.resolvedTheme).toBe("dark");
    expect(localStorage.getItem(MIRROR_KEY)).toBeTruthy();
  });
});

describe("an older record is migrated on disk, not only in memory", () => {
  const putRaw = (value: unknown) => updateRecord<unknown>("settings", "prefs", () => value);

  it("writes a version 1 record back at the current version with the migrated hue, once", async () => {
    await putRaw({ schemaVersion: 1, rev: 4, accentHue: 265, theme: "light" });
    expect((await readSettings()).stale, "readSettings alone does not write").toBe(true);
    expect(((await readRecord<{ schemaVersion: number }>("settings", "prefs")) as { schemaVersion: number }).schemaVersion).toBe(1);

    const first = await readAndMigrateSettings();
    expect(first.settings.accentHue).toBe(DEFAULT_SETTINGS.accentHue);
    expect(first.settings.theme).toBe("light");
    const stored = (await readRecord<{ schemaVersion: number; accentHue: number; rev: number }>("settings", "prefs"))!;
    expect(stored).toMatchObject({ schemaVersion: SETTINGS_SCHEMA_VERSION, accentHue: DEFAULT_SETTINGS.accentHue, rev: 5 });

    const second = await readAndMigrateSettings();
    const again = (await readRecord<{ rev: number }>("settings", "prefs"))!;
    expect(again.rev, "a migrated record is not written again").toBe(5);
    expect(second.settings.accentHue).toBe(DEFAULT_SETTINGS.accentHue);
  });

  it("leaves a version 1 record that holds a real hue at that hue", async () => {
    await putRaw({ schemaVersion: 1, rev: 1, accentHue: 200 });
    expect((await readAndMigrateSettings()).settings.accentHue).toBe(200);
    expect(((await readRecord<{ schemaVersion: number }>("settings", "prefs"))!).schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
  });

  it("moves a stored editor mode of \"edit\" to live once, because live is what the app opens on now", async () => {
    await putRaw({ schemaVersion: 3, rev: 2, editor: { mode: "edit", spellcheck: true } });
    expect(validateSettings({ schemaVersion: 3, editor: { mode: "edit" } }).settings.editor.mode, "read as live before anything is written").toBe("live");
    const read = await readAndMigrateSettings();
    expect(read.settings.editor.mode).toBe("live");
    const stored = (await readRecord<{ schemaVersion: number; editor: { mode: string; spellcheck?: boolean } }>("settings", "prefs"))!;
    expect(stored, "the record on disk says live, and the rest of the editor block is kept").toMatchObject({
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      editor: { mode: "live", spellcheck: true },
    });

    // Picking Source after the upgrade writes "edit" against the new version, and the migration never runs
    // again: the person's choice is the one that stays.
    await updateRecord("settings", "prefs", (current) => ({ ...(current as object), editor: { ...(current as { editor: object }).editor, mode: "edit" } }));
    const after = await readAndMigrateSettings();
    expect(after.settings.editor.mode, "a choice made after the upgrade is not migrated away").toBe("edit");
  });

  it("leaves a stored mode of read or live alone", async () => {
    for (const mode of ["read", "live"] as const) {
      await putRaw({ schemaVersion: 3, rev: 3, editor: { mode } });
      expect((await readAndMigrateSettings()).settings.editor.mode).toBe(mode);
      expect(((await readRecord<{ editor: { mode: string } }>("settings", "prefs"))!).editor.mode).toBe(mode);
    }
  });

  it("keeps a shortcut the reader repairs on disk, so the row that explains it survives the upgrade", async () => {
    // validateSettings drops a shortcut the app cannot allow, and says so on the row. The migration must not
    // write that repair back: the value stays on disk until the person resets it, or the first load of the
    // new version deletes a shortcut they never chose to remove and never see why.
    await putRaw({ schemaVersion: 2, rev: 7, hotkeys: { "edit.undo": "Mod+K" } });
    const read = await readAndMigrateSettings();
    expect(read.settings.hotkeys, "the default applies while the record is read").toEqual({});
    expect(problemFields(read.problems)).toEqual(["hotkeys.edit.undo"]);
    const stored = (await readRecord<{ schemaVersion: number; rev: number; hotkeys: Record<string, string> }>("settings", "prefs"))!;
    expect(stored, "the unusable shortcut is still on disk to be reported").toMatchObject({
      schemaVersion: SETTINGS_SCHEMA_VERSION,
      rev: 8,
      hotkeys: { "edit.undo": "Mod+K" },
    });
    const second = await readAndMigrateSettings();
    expect(problemFields(second.problems), "the row keeps showing after the upgrade").toEqual(["hotkeys.edit.undo"]);
    expect((await readRecord<{ rev: number }>("settings", "prefs"))!.rev, "and the record is not written again").toBe(8);
  });

  it("does not write when there is no record, or the record is current", async () => {
    expect((await readAndMigrateSettings()).found).toBe(false);
    expect(await readRecord("settings", "prefs")).toBeNull();
  });
});

describe("stored shortcuts", () => {
  it("keeps a combination this build can read, trimmed", () => {
    const { settings, problems } = validateSettings({ hotkeys: { "palette.toggle": " Mod+Alt+P ", "find.open": "Alt+F3" } });
    expect(settings.hotkeys).toEqual({ "palette.toggle": "Mod+Alt+P", "find.open": "Alt+F3" });
    expect(problems).toEqual([]);
  });

  it("drops one it cannot read and says so, instead of keeping a shortcut that does nothing", () => {
    const { settings, problems } = validateSettings({ hotkeys: { "palette.toggle": "Hyper+K", "find.open": "Mod+Alt+G" } });
    expect(settings.hotkeys).toEqual({ "find.open": "Mod+Alt+G" });
    expect(problemFields(problems)).toEqual(["hotkeys.palette.toggle"]);
  });
});

describe("stored shortcuts that parse but are not allowed", () => {
  it("drops one that clashes with another command and reports it with the reason", () => {
    const { settings, problems } = validateSettings({ hotkeys: { "edit.undo": "Mod+K" } });
    expect(settings.hotkeys).toEqual({});
    expect(problemFields(problems)).toEqual(["hotkeys.edit.undo"]);
    expect(problems[0].message).toContain('"Command palette"');
  });

  it("drops a bare key, a copy chord and Esc", () => {
    const { settings, problems } = validateSettings({ hotkeys: { "edit.undo": "J", "edit.redo": "Mod+C", "find.open": "Escape" } });
    expect(settings.hotkeys).toEqual({});
    expect(problemFields(problems).sort()).toEqual(["hotkeys.edit.redo", "hotkeys.edit.undo", "hotkeys.find.open"]);
  });

  it("keeps the first of two overrides that want the same key, in the order the keymap applies them", () => {
    const { settings, problems } = validateSettings({ hotkeys: { "find.open": "Mod+J", "palette.toggle": "Mod+J" } });
    expect(settings.hotkeys).toEqual({ "palette.toggle": "Mod+J" });
    expect(problemFields(problems)).toEqual(["hotkeys.find.open"]);
  });

  it("drops an override for a command that cannot be rebound, and leaves an id this build does not know", () => {
    // Escape has to keep closing things, so a stored override for it is dropped; an id this build has never
    // heard of is left alone, because a build that does know it may read the record next.
    const { settings, problems } = validateSettings({ hotkeys: { "panel.close": "Mod+J", "future.command": "Mod+Alt+J" } });
    expect(settings.hotkeys).toEqual({ "future.command": "Mod+Alt+J" });
    expect(problemFields(problems)).toEqual(["hotkeys.panel.close"]);
  });
});

describe("the graph's own numbers", () => {
  it("gives a record written before they existed the defaults, and says nothing about it", () => {
    // Version 5 is a record from before this section existed. It is not a fault: the graph it had is the
    // graph these defaults describe.
    const { settings, problems } = validateSettings({ schemaVersion: 5, theme: "dark", accentHue: 227.3 });
    expect(settings.graph).toEqual(DEFAULT_SETTINGS.graph);
    expect(problems).toEqual([]);
  });

  it("keeps a set of forces and two drawing choices through a round trip", () => {
    const { settings, problems } = validateSettings({ graph: { forces: { repel: 2600, link: 120, centre: 0.011 }, arrows: true, labelZoom: 60 } });
    expect(settings.graph.forces).toEqual({ repel: 2600, link: 120, centre: 0.011 });
    expect(settings.graph.arrows).toBe(true);
    expect(settings.graph.labelZoom).toBe(60);
    expect(problems).toEqual([]);
  });

  it("pulls a force back to the nearest number the layout is usable at, and says which one", () => {
    // A repel of zero is every node on top of every other, so it becomes the softest repulsion the graph
    // will draw; a link of 900 is a picture that never closes, so it becomes the longest link allowed. The
    // number he typed is not obeyed and it is not silently thrown away either: the record says what it did.
    const { settings, problems } = validateSettings({ graph: { forces: { repel: 0, link: 900, centre: 0.5 } } });
    expect(settings.graph.forces).toEqual({ repel: 400, link: 200, centre: 0.02 });
    expect(problemFields(problems).sort()).toEqual(["graph.forces.centre", "graph.forces.link", "graph.forces.repel"]);
  });

  it("treats a graph section that is not an object as absent, and keeps the rest of the record", () => {
    const { settings, problems } = validateSettings({ theme: "light", graph: "amber" });
    expect(settings.graph).toEqual(DEFAULT_SETTINGS.graph);
    expect(settings.theme).toBe("light");
    expect(problemFields(problems)).toEqual(["graph"]);
  });
});

describe("the layout switch", () => {
  it("starts on the tuned solver, so a version 6 record is the picture it had", () => {
    const { settings, problems } = validateSettings({ schemaVersion: 6 });
    expect(settings.graph.solver).toBe("ours");
    expect(settings.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(problems).toEqual([]);
  });

  it("keeps a choice of d3, and repairs a layout it does not know", () => {
    expect(validateSettings({ graph: { solver: "d3" } }).settings.graph.solver).toBe("d3");
    const odd = validateSettings({ graph: { solver: "barnes-hut" } });
    expect(odd.settings.graph.solver).toBe("ours");
    expect(odd.problems.some((p) => p.field === "graph.solver")).toBe(true);
  });
});

describe("colour groups in the settings", () => {
  it("are empty on a record that never had them", () => {
    const { settings, problems } = validateSettings({ schemaVersion: 7 });
    expect(settings.graph.groups).toEqual([]);
    expect(settings.schemaVersion).toBe(SETTINGS_SCHEMA_VERSION);
    expect(problems).toEqual([]);
  });

  it("keep their order, drop a rule with nothing to match, and clamp a hue", () => {
    const { settings, problems } = validateSettings({
      graph: {
        groups: [
          { kind: "tag", value: "#work", hue: 40 },
          { kind: "folder", value: "Projects", hue: 180 },
          { kind: "tag", value: "   ", hue: 10 },
          { kind: "colour", value: "x", hue: 10 },
          { kind: "folder", value: "Archive", hue: 900 },
        ],
      },
    });
    expect(settings.graph.groups).toEqual([
      { kind: "tag", value: "work", hue: 40 },
      { kind: "folder", value: "Projects", hue: 180 },
      { kind: "folder", value: "Archive", hue: 359 },
    ]);
    const said = problems.filter((p) => p.field.startsWith("graph.groups")).map((p) => p.field);
    expect(said).toContain("graph.groups.2");
    expect(said).toContain("graph.groups.3");
  });
});
