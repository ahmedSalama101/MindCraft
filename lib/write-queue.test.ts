import { describe, expect, it } from "vitest";
import { createSerialQueue } from "./write-queue";

/** A write that takes as long as it is told to, so an earlier call can finish after a later one would. */
function slowStore(delays: number[]) {
  const written: string[] = [];
  let call = 0;
  const write = async (value: string) => {
    const delay = delays[call++] ?? 0;
    await new Promise((r) => setTimeout(r, delay));
    written.push(value);
  };
  return { written, write };
}

describe("the workspace write queue", () => {
  it("lands the last value asked for last, even when an earlier write is slower", async () => {
    const store = slowStore([40, 0]);
    const queue = createSerialQueue();
    const write = (value: string) => queue(() => store.write(value));
    const first = write("autosave of the notes before the purge");
    const second = write("the purge");
    await Promise.all([first, second]);
    expect(store.written).toEqual(["autosave of the notes before the purge", "the purge"]);
    expect(store.written.at(-1)).toBe("the purge");
  });

  it("keeps going after a failed write, and the caller still sees the failure", async () => {
    const written: string[] = [];
    const queue = createSerialQueue();
    const write = (value: string) => queue(async () => {
      if (value === "fails") throw new Error("quota");
      written.push(value);
    });
    await expect(write("fails")).rejects.toThrow("quota");
    await write("after the failure");
    expect(written).toEqual(["after the failure"]);
  });
});

describe("a purge behind an autosave", () => {
  it("runs a delete only after the write that was already asked for", async () => {
    const ops: string[] = [];
    const queue = createSerialQueue();
    const autosave = queue(async () => {
      // the write takes a while; the delete is instant. Without one queue the delete would overtake it.
      await new Promise((r) => setTimeout(r, 40));
      ops.push("write: the notes as they were");
    });
    const purge = queue(async () => {
      ops.push("delete: everything");
    });
    await Promise.all([autosave, purge]);
    expect(ops).toEqual(["write: the notes as they were", "delete: everything"]);
  });
});

describe("createSerialQueue", () => {
  it("orders a compare-and-set edit behind the autosave it could overtake", async () => {
    const order: string[] = [];
    const queue = createSerialQueue();
    const autosave = queue(async () => {
      await new Promise((r) => setTimeout(r, 40));
      order.push("autosave");
    });
    const edit = queue(async () => {
      order.push("edit");
      return "edited";
    });
    expect(await edit).toBe("edited");
    await autosave;
    expect(order).toEqual(["autosave", "edit"]);
  });

  it("returns each operation's own value, and a failure does not take the next one with it", async () => {
    const queue = createSerialQueue();
    const bad = queue(async () => {
      throw new Error("refused");
    });
    const good = queue(async () => 42);
    await expect(bad).rejects.toThrow("refused");
    expect(await good).toBe(42);
  });
});
