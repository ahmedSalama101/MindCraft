import { beforeEach, describe, expect, it } from "vitest";
import { AttachmentTooLarge, MAX_ATTACHMENT_BYTES, clearFiles, getFile, listFiles, putFile, remapAttachmentRefs, restoreFile } from "./attachments";

const bytes = (n: number) => new Uint8Array(Array.from({ length: n }, (_, i) => i + 1));

describe("restoring a file from a backup", () => {
  beforeEach(async () => {
    await clearFiles();
  });

  it("keeps its original id when nothing holds that id", async () => {
    const blob = new Blob([bytes(4)]);
    const done = await restoreFile({ id: "file0001", name: "a.png", type: "image/png", blob });
    expect(done).toEqual({ id: "file0001", keptSeparately: false });
    const stored = await getFile("file0001");
    expect(stored?.size).toBe(4);
  });

  it("never overwrites a local file that already has that id", async () => {
    const local = await putFile(new File([bytes(10)], "mine.png", { type: "image/png" }));
    expect((await getFile(local.id))?.size).toBe(10);

    const done = await restoreFile({ id: local.id, name: "theirs.png", type: "image/png", blob: new Blob([bytes(9)]) });

    const after = await getFile(local.id);
    expect(after?.size).toBe(10);
    expect(after?.name).toBe("mine.png");
    expect(done.keptSeparately).toBe(true);
    expect(done.id).not.toBe(local.id);
    const kept = await getFile(done.id);
    expect(kept?.size).toBe(9);
    expect(kept?.name).toBe("theirs.png");
    expect((await listFiles()).map((f) => f.id).sort()).toEqual([local.id, done.id].sort());
  });

  it("keeps both copies even when the incoming bytes are identical", async () => {
    const local = await putFile(new File([bytes(3)], "same.png", { type: "image/png" }));
    const done = await restoreFile({ id: local.id, name: "same.png", type: "image/png", blob: new Blob([bytes(3)]) });
    expect(done.keptSeparately).toBe(true);
    expect(await listFiles()).toHaveLength(2);
  });
});

describe("two restores of the same id at the same moment", () => {
  it("stores both, one under a fresh id, instead of one overwriting the other", async () => {
    const blob = new Blob([bytes(6)]);
    const [one, two] = await Promise.all([
      restoreFile({ id: "file0009", name: "a.png", type: "image/png", blob }),
      restoreFile({ id: "file0009", name: "a.png", type: "image/png", blob }),
    ]);
    expect(one.id).not.toBe(two.id);
    expect([one.keptSeparately, two.keptSeparately].sort()).toEqual([false, true]);
    expect((await listFiles()).filter((f) => f.id === one.id || f.id === two.id)).toHaveLength(2);
  });

  it("points a note at the copy that came in when a file id had to change", () => {
    const notes = [{ content: "see attach:file0001 and attach:file00012" }];
    const moved = remapAttachmentRefs(notes, new Map([["file0001", "fresh0002"]]));
    // the id that changed is rewritten, and the longer id that merely starts with it is not
    expect(moved[0].content).toBe("see attach:fresh0002 and attach:file00012");
  });

  it("leaves notes alone when no file id changed", () => {
    const notes = [{ content: "see attach:file0001" }];
    expect(remapAttachmentRefs(notes, new Map())).toBe(notes);
    expect(remapAttachmentRefs(notes, new Map([["other0009", "fresh0002"]]))[0]).toBe(notes[0]);
  });
});

describe("the size a single attachment may be", () => {
  beforeEach(async () => {
    await clearFiles();
  });

  it("takes a file at the limit and refuses one over it, naming the file and the limit", async () => {
    const atLimit = new File([new Uint8Array(MAX_ATTACHMENT_BYTES)], "at-limit.png", { type: "image/png" });
    expect((await putFile(atLimit)).name).toBe("at-limit.png");

    const over = new File([new Uint8Array(MAX_ATTACHMENT_BYTES + 1)], "huge.mov", { type: "video/quicktime" });
    await expect(putFile(over)).rejects.toBeInstanceOf(AttachmentTooLarge);
    // The message is what a person reads: the file, its size, and the rule.
    await expect(putFile(over)).rejects.toThrow(/"huge\.mov" is 10\.0 MB, and a single file can be at most 10 MB/);
  });

  it("stores nothing for a file it refused", async () => {
    await expect(putFile(new File([new Uint8Array(MAX_ATTACHMENT_BYTES + 1)], "huge.mov", { type: "video/quicktime" }))).rejects.toBeInstanceOf(AttachmentTooLarge);
    expect(await listFiles()).toEqual([]);
  });
});
