import { describe, expect, it } from "vitest";
import { basicProperties, formatStamp } from "./property-basics";

const at = (y: number, mo: number, d: number, h: number, mi: number) => new Date(y, mo, d, h, mi).getTime();

describe("the stamps the app fills in itself", () => {
  it("reads a stamp the way a person does, with no comma to split it", () => {
    expect(formatStamp(at(2026, 11, 11, 0, 9))).toBe("11 Dec 2026 00:09");
  });

  it("has nothing to show for a stamp that is not a time", () => {
    expect(formatStamp(Number.NaN)).toBe("");
    expect(basicProperties({ created: Number.NaN, updated: Number.NaN }, [])).toEqual([]);
  });

  it("puts created before last edited", () => {
    const rows = basicProperties({ created: at(2026, 11, 11, 0, 9), updated: at(2026, 11, 12, 18, 30) }, []);
    expect(rows.map((r) => r.key)).toEqual(["created", "updated"]);
    expect(rows[1].values).toEqual(["12 Dec 2026 18:30"]);
  });

  it("leaves a stamp he wrote alone and keeps the other one", () => {
    const rows = basicProperties({ created: at(2026, 11, 11, 0, 9), updated: at(2026, 11, 12, 18, 30) }, ["Created"]);
    expect(rows.map((r) => r.key)).toEqual(["updated"]);
  });

  it("draws no creator row until a note has one, and his own author key wins", () => {
    const stamps = { created: at(2026, 11, 11, 0, 9), updated: at(2026, 11, 11, 0, 9) };
    expect(basicProperties(stamps, []).some((r) => r.key === "author")).toBe(false);
    expect(basicProperties({ ...stamps, author: "MindCraft AI" }, [])[2].values).toEqual(["MindCraft AI"]);
    expect(basicProperties({ ...stamps, author: "MindCraft AI" }, ["author"]).some((r) => r.key === "author")).toBe(false);
  });
});
