import { describe, expect, it } from "vitest";
import { MAIN_APP, testCopyNotice } from "./build-info";

describe("only the test copy announces itself", () => {
  it("says so on the Pages build", () => {
    const notice = testCopyNotice("/MindCraft");
    expect(notice).not.toBeNull();
    expect(notice?.line).toContain("Test copy");
    expect(notice?.line).toContain("do not move to the main app");
    expect(notice?.href).toBe(MAIN_APP);
  });

  it("says nothing on the main app", () => {
    // The Vercel build has no base path. A banner there would be the app telling him its own address.
    expect(testCopyNotice("")).toBeNull();
    expect(testCopyNotice(undefined)).toBeNull();
  });

  it("does not mistake another path for the test copy", () => {
    expect(testCopyNotice("/mindcraft")).toBeNull();
    expect(testCopyNotice("/")).toBeNull();
  });
});
