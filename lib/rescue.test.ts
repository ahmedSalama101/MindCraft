import { beforeEach, describe, expect, it } from "vitest";
import { SPACES_KEY, WORKSPACE_KEY, clearDocs, docKeys, readDoc, writeDoc, workspaceKey } from "./store";
import { SPACES_SCHEMA_VERSION, ensureSpaces, liveSpaces, newSpaceId, readSpaces, writeSpaces } from "./spaces";
import type { MirrorRecord } from "./spaces";
import type { Note } from "./notes";
import { clearFiles, putFile } from "./attachments";
import { resetSettings } from "./settings";
import { rescueChoose, rescueExport, rescueIndexState, rescueRebuildIndex, rescueSurvey } from "./rescue";

const noteIn = (id: string, title: string, content = `# ${title}\n`, extra: Partial<Note> = {}): Note => ({
  id, title, folder: "", content, created: 1, updated: 1, ...extra,
});

/** The state the deploy created: a space holding one notebook, and an older build's record holding another. */
async function twoCopies() {
  const id = newSpaceId();
  await writeSpaces({ spaces: [{ id, name: "Notes", created: 10 }], schemaVersion: SPACES_SCHEMA_VERSION });
  await writeDoc(workspaceKey(id), { notes: [noteIn("space001", "In the space", "space body")], folders: ["Work"] });
  await writeDoc(WORKSPACE_KEY, {
    notes: [noteIn("legacy01", "From the old build", "old body", { updated: 50 }), noteIn("legacy02", "Second old note", "old 2", { updated: 60 })],
    folders: [],
  });
  return id;
}

beforeEach(async () => {
  await clearDocs();
  await resetSettings();
  await clearFiles();
});

describe("a device holding two different copies", () => {
  it("lists both, with what a person needs to recognise them", async () => {
    const id = await twoCopies();
    const survey = await rescueSurvey();
    if (survey.status !== "ok") throw new Error("the survey failed");

    expect(survey.conflict, "the start would refuse, which is the state this exists for").toBe(true);
    expect(survey.index.status).toBe("ok");
    expect(survey.copies).toHaveLength(2);

    const space = survey.copies.find((copy) => copy.id === id);
    const legacy = survey.copies.find((copy) => copy.kind === "legacy");
    expect(space).toMatchObject({ kind: "space", name: "Notes", notes: 1, sample: ["In the space"] });
    expect(legacy).toMatchObject({ notes: 2, lastModified: 60, sample: ["From the old build", "Second old note"] });
  });

  it("exports either copy without opening it: a full backup and a readable document", async () => {
    const id = await twoCopies();
    const json = await rescueExport("legacy", "json");
    if (json.status !== "exported") throw new Error(`the export failed: ${json.status}`);
    const parsed = JSON.parse(json.text);
    expect(parsed.version, "a format the ordinary import screen reads").toBe(4);
    expect(parsed.notes.map((note: Note) => note.title)).toEqual(["From the old build", "Second old note"]);
    expect(json.filename).toMatch(/^mindcraft-rescue-.*\.json$/);

    const md = await rescueExport(id, "markdown");
    if (md.status !== "exported") throw new Error("the markdown export failed");
    expect(md.text).toContain("## In the space");
    expect(md.text).toContain("space body");
    expect(md.filename).toMatch(/\.md$/);
  });

  it("names an attachment in the Markdown instead of letting it disappear", async () => {
    await putFile(new File([new Uint8Array([1, 2, 3, 4])], "photo.png", { type: "image/png" }));
    const stored = (await import("./attachments")).listFiles;
    const files = await stored();
    const id = newSpaceId();
    await writeSpaces({ spaces: [{ id, name: "Notes", created: 10 }], schemaVersion: SPACES_SCHEMA_VERSION });
    await writeDoc(workspaceKey(id), {
      notes: [noteIn("space001", "With a picture", `# With a picture\n\n![](attach:${files[0].id})\n\nand one gone ![](attach:missing1)`)],
      folders: [],
    });

    const survey = await rescueSurvey();
    if (survey.status !== "ok") throw new Error("the survey failed");
    expect(survey.attachments, "what a JSON export carries").toEqual({ count: 1, bytes: 4 });
    expect(survey.copies[0].attachments).toEqual({ referenced: 2, missing: 1 });

    const md = await rescueExport(id, "markdown");
    if (md.status !== "exported") throw new Error("the markdown export failed");
    expect(md.text).toContain(`attach:${files[0].id}`);
    expect(md.text).toContain("attach:missing1");
    expect(md.text).toMatch(/not in this Markdown file/);
  });

  it("continues with the copy the person picks, and the start opens afterwards", async () => {
    const id = await twoCopies();
    const outcome = await rescueChoose("legacy");
    if (outcome.status !== "chosen") throw new Error(`the choice failed: ${outcome.status}`);

    expect(outcome.spaceId).toBe(id);
    expect(outcome.archived).toHaveLength(1);
    // Every note of the chosen copy is in the notebook that opens now.
    expect((await readDoc<{ notes: Note[] }>(workspaceKey(id)))?.notes.map((note) => note.title)).toEqual(["From the old build", "Second old note"]);
    // The copy that lost is still on the device, byte for byte, under its archive key.
    expect((await readDoc<{ notes: Note[] }>(outcome.archived[0].id))?.notes.map((note) => note.title)).toEqual(["In the space"]);
    // And the old record is the marked mirror, so the next start does not refuse.
    expect((await readDoc<MirrorRecord>(WORKSPACE_KEY))?.mirror).toBe(true);
    const started = await ensureSpaces();
    expect(started.status).toBe("ready");
  });

  it("can continue with the space instead, keeping the old record's notes in the archive", async () => {
    const id = await twoCopies();
    const outcome = await rescueChoose(id);
    if (outcome.status !== "chosen") throw new Error("the choice failed");

    expect((await readDoc<{ notes: Note[] }>(workspaceKey(id)))?.notes.map((note) => note.title)).toEqual(["In the space"]);
    expect((await readDoc<{ notes: Note[] }>(outcome.archived[0].id))?.notes.map((note) => note.title)).toEqual(["From the old build", "Second old note"]);
    expect((await ensureSpaces()).status).toBe("ready");
  });

  it("keeps the archive visible to the survey, so it survives a reload, and exports it by id", async () => {
    // The Settings section has to stay on screen "while there is a saved copy", and a reload wipes whatever
    // the screen remembered. The survey is the source, and the id it hands back is exportable.
    const id = await twoCopies();
    const outcome = await rescueChoose("legacy");
    if (outcome.status !== "chosen") throw new Error("the choice failed");
    expect(outcome.archived).toHaveLength(1);
    expect(outcome.archived[0]).toMatchObject({ name: "Notes", notes: 1, sample: ["In the space"] });

    const survey = await rescueSurvey();
    if (survey.status !== "ok") throw new Error("the survey failed");
    expect(survey.archived).toHaveLength(1);
    expect(survey.archived[0].id).toBe(outcome.archived[0].id);
    expect(survey.archived[0].archivedAt).toBeGreaterThan(0);

    const exported = await rescueExport(survey.archived[0].id, "json");
    if (exported.status !== "exported") throw new Error("the archived copy did not export");
    expect(JSON.parse(exported.text).notes.map((note: Note) => note.title)).toEqual(["In the space"]);
    expect(id).toBeTruthy();
  });

  it("deletes nothing on any path: every original key is still readable afterwards", async () => {
    const id = await twoCopies();
    const before = (await docKeys()).filter((key) => key === WORKSPACE_KEY || key === workspaceKey(id)).sort();
    const outcome = await rescueChoose("legacy");
    if (outcome.status !== "chosen") throw new Error("the choice failed");
    const after = (await docKeys()).filter((key) => key === WORKSPACE_KEY || key === workspaceKey(id)).sort();
    expect(after, "the two records still exist").toEqual(before);
    expect(await readDoc(WORKSPACE_KEY), "the old record is the mirror now, and its bytes are in the archive").not.toBeNull();
  });
});

describe("a device whose list of notebooks is damaged", () => {
  async function damaged() {
    const first = newSpaceId();
    const second = newSpaceId();
    await writeDoc(SPACES_KEY, { spaces: "not a list", schemaVersion: 99 });
    await writeDoc(workspaceKey(first), { notes: [noteIn("first001", "First notebook", "one"), noteIn("first002", "Second note", "two")], folders: [] });
    await writeDoc(workspaceKey(second), { notes: [noteIn("second01", "Another notebook", "three")], folders: [] });
    await writeDoc(WORKSPACE_KEY, { notes: [noteIn("legacy01", "Only in the old record", "four")], folders: [] });
    return { first, second };
  }

  it("says the list is damaged and still exports a notebook out of it", async () => {
    const { first } = await damaged();
    const state = await rescueIndexState();
    expect(state.status).toBe("invalid");
    expect(state.problems.length).toBeGreaterThan(0);

    const survey = await rescueSurvey();
    if (survey.status !== "ok") throw new Error("the survey failed");
    expect(survey.index.status).toBe("invalid");
    expect(survey.copies).toHaveLength(3);

    const exported = await rescueExport(first, "json");
    if (exported.status !== "exported") throw new Error("the export failed");
    expect(JSON.parse(exported.text).notes.map((note: Note) => note.title)).toEqual(["First notebook", "Second note"]);
  });

  it("rebuilds the list from the records that are here, and the app opens again", async () => {
    const { first, second } = await damaged();
    const rebuilt = await rescueRebuildIndex();
    if (rebuilt.status !== "rebuilt") throw new Error(`the rebuild failed: ${rebuilt.status}`);

    expect(rebuilt.spaces).toHaveLength(3);
    expect(rebuilt.spaces.map((space) => space.id)).toEqual(expect.arrayContaining([first, second]));
    // The old record becomes its own space rather than being merged into either of them.
    const adopted = rebuilt.spaces.find((space) => space.id !== first && space.id !== second);
    expect(adopted?.name).toBe("The notebook from before spaces");
    expect((await readDoc<{ notes: Note[] }>(workspaceKey(adopted!.id)))?.notes.map((note) => note.title)).toEqual(["Only in the old record"]);
    // The damaged record and the old record are both archived, byte for byte, and each is described.
    const indexArchive = rebuilt.archived.find((entry) => entry.name === "The list of notebooks (as it was)");
    expect(indexArchive, "the damaged index is archived and described").toBeTruthy();
    expect((await readDoc<{ spaces: string }>(indexArchive!.id))?.spaces).toBe("not a list");
    const legacyArchive = rebuilt.archived.find((entry) => entry.name === "The notebook from before spaces");
    expect(legacyArchive, "the old record is archived with its note counted").toMatchObject({ notes: 1, sample: ["Only in the old record"] });
    expect(legacyArchive!.archivedAt).toBeGreaterThan(0);

    const record = await readSpaces();
    expect(record.status).toBe("ok");
    const started = await ensureSpaces();
    expect(started.status, "the app opens again").toBe("ready");
    expect(liveSpaces(started.status === "ready" ? started.spaces : [])).toHaveLength(3);

    // Every note is still somewhere: two in the first record, one in the second, one in the space the old
    // record became.
    const all: string[] = [];
    for (const space of record.status === "ok" ? record.index.spaces : []) {
      const doc = await readDoc<{ notes: Note[] }>(workspaceKey(space.id));
      all.push(...(doc?.notes.map((note) => note.title) ?? []));
    }
    expect(all.sort()).toEqual(["Another notebook", "First notebook", "Only in the old record", "Second note"]);
  });

  it("refuses to choose while the list is damaged, and says what to do first", async () => {
    const { first } = await damaged();
    const outcome = await rescueChoose(first);
    expect(outcome.status).toBe("refused");
    if (outcome.status === "refused") expect(outcome.reason).toMatch(/Rebuild/i);
  });
});
