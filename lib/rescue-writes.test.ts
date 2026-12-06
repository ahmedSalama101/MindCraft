import { beforeEach, describe, expect, it } from "vitest";
import { WORKSPACE_KEY, clearDocs, readDoc, setStoreUnreadable, storeIsUnreadable, writeDoc } from "./store";
import { withRescueWrite } from "./rescue-writes";

beforeEach(async () => {
  setStoreUnreadable(false);
  await clearDocs();
});

describe("the one write a rescue is allowed while the app is refusing", () => {
  it("refuses the write outside the wrapper, which is the state a failed start is in", async () => {
    setStoreUnreadable(true);
    await expect(writeDoc(WORKSPACE_KEY, { notes: [], folders: [] })).rejects.toThrow(/could not read your notes when it started/);
  });

  it("lets one write through and puts the refusal back when the call settles", async () => {
    setStoreUnreadable(true);
    const written = await withRescueWrite(async () => {
      await writeDoc(WORKSPACE_KEY, { notes: [], folders: ["kept"] });
      return (await readDoc<{ folders: string[] }>(WORKSPACE_KEY))?.folders;
    });
    expect(written).toEqual(["kept"]);
    expect(storeIsUnreadable()).toBe(true);
    await expect(writeDoc(WORKSPACE_KEY, { notes: [], folders: [] })).rejects.toThrow(/could not read your notes when it started/);
  });

  it("puts the refusal back when the call fails, and passes the failure on", async () => {
    setStoreUnreadable(true);
    await expect(
      withRescueWrite(async () => {
        throw new Error("the record could not be written");
      }),
    ).rejects.toThrow("the record could not be written");
    expect(storeIsUnreadable()).toBe(true);
  });

  it("leaves a device that was writable writable", async () => {
    await withRescueWrite(async () => {
      await writeDoc(WORKSPACE_KEY, { notes: [], folders: [] });
    });
    expect(storeIsUnreadable()).toBe(false);
    await expect(writeDoc(WORKSPACE_KEY, { notes: [], folders: [] })).resolves.toBeUndefined();
  });

  it("does not let a second rescue write start inside the first", async () => {
    setStoreUnreadable(true);
    await expect(
      withRescueWrite(async () => {
        await withRescueWrite(async () => writeDoc(WORKSPACE_KEY, { notes: [], folders: [] }));
      }),
    ).rejects.toThrow(/already running/);
    expect(storeIsUnreadable()).toBe(true);
  });
});
