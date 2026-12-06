import { beforeEach, describe, expect, it } from "vitest";
import { DOCS, SPACES_KEY, WORKSPACE_KEY, clearDocs, putRecords, setStoreUnreadable, writeDoc } from "./store";
import { DAMAGED_LIST, indexIsDamaged, rescueMode, rescueNeeded } from "./rescue-view";
import type { Note } from "./notes";

const note = (id: string, title: string): Note => ({ id, title, folder: "", content: `# ${title}\n`, created: 1, updated: 1 });

const spaceRecord = (title: string) => ({ notes: [note("aaaaaaa1", title)], folders: [] as string[] });

const index = (ids: string[]) => ({ spaces: ids.map((id) => ({ id, name: id, created: 1 })), schemaVersion: 1 });

beforeEach(async () => {
  setStoreUnreadable(false);
  await clearDocs();
});

describe("whether Settings looks for a rescue at all", () => {
  it("says nothing on a device that has never had a notebook in a space", async () => {
    // A record from before spaces is every device's first day, not a problem.
    await writeDoc(WORKSPACE_KEY, spaceRecord("Old"));
    expect(await rescueNeeded()).toBe(false);
  });

  it("says nothing on a migrated device whose old record is the marked mirror", async () => {
    await writeDoc(SPACES_KEY, index(["one"]));
    await putRecords([{ store: DOCS, key: "workspace:one", value: spaceRecord("Home") }]);
    await writeDoc(WORKSPACE_KEY, { ...spaceRecord("Home"), mirror: true });
    expect(await rescueNeeded()).toBe(false);
  });

  it("looks when an unmarked old record sits beside a notebook in a space", async () => {
    // The pair the start refuses when they disagree. The probe does not decide whether they do.
    await writeDoc(SPACES_KEY, index(["one"]));
    await putRecords([{ store: DOCS, key: "workspace:one", value: spaceRecord("Home") }]);
    await writeDoc(WORKSPACE_KEY, spaceRecord("Old"));
    expect(await rescueNeeded()).toBe(true);
  });

  it("looks when the list of notebooks does not validate", async () => {
    await writeDoc(SPACES_KEY, { spaces: "not a list", schemaVersion: 1 });
    expect(await rescueNeeded()).toBe(true);
  });

  it("looks when a copy has already been kept, so the section stays after a reload", async () => {
    await writeDoc("archive:1000:workspace", spaceRecord("Kept"));
    expect(await rescueNeeded()).toBe(true);
  });

  it("looks when the device cannot be read at all, rather than staying quiet", async () => {
    const real = globalThis.indexedDB;
    // A probe that throws is the one case where saying nothing would hide the very state this exists for.
    Object.defineProperty(globalThis, "indexedDB", { value: undefined, configurable: true });
    expect(await rescueNeeded()).toBe(true);
    Object.defineProperty(globalThis, "indexedDB", { value: real, configurable: true });
  });
});

describe("the boot's question about a damaged list", () => {
  it("answers yes only for a record that does not validate", async () => {
    expect(await indexIsDamaged(), "nothing stored").toBe(false);
    await writeDoc(SPACES_KEY, index(["one"]));
    expect(await indexIsDamaged(), "a valid list").toBe(false);
    await writeDoc(SPACES_KEY, { spaces: "not a list", schemaVersion: 1 });
    expect(await indexIsDamaged()).toBe(true);
  });

  it("says the damaged list in one sentence, with none of the validator's words in it", () => {
    // The sentence the banner and the section both use. The validator's lines ("spaces is not a list") are
    // what a person must not be shown first, so this asserts they are not in it.
    expect(DAMAGED_LIST).toContain("damaged");
    expect(DAMAGED_LIST).not.toMatch(/schemaVersion|is not a list|is not an object/);
  });
});

describe("which rescue screen a survey means", () => {
  const base = { conflict: false, index: { status: "ok" as const, problems: [] }, archived: [] };

  it("puts the damaged list before the choice, because a choice is refused while the list is damaged", () => {
    expect(rescueMode({ ...base, conflict: true, index: { status: "invalid", problems: ["spaces is not a list"] } })).toBe("damaged");
  });

  it("offers the choice when two copies disagree", () => {
    expect(rescueMode({ ...base, conflict: true })).toBe("conflict");
  });

  it("shows the saved copies alone when nothing is wrong any more", () => {
    expect(rescueMode({ ...base, archived: [{ id: "archive:1:workspace", name: "Kept", notes: 1, lastModified: 1, archivedAt: 1, sample: [] }] })).toBe("archive");
  });

  it("is nothing at all on a healthy device", () => {
    expect(rescueMode(base)).toBe("none");
  });
});
