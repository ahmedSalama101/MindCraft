import { beforeEach, describe, expect, it } from "vitest";
import { AI_FEATURES, AI_KEY, OFF_BY_DEFAULT, emptyConfig, featureOn, loadConfig, saveAIFeatures } from "./ai";
import { deleteDoc } from "./store";

const stored = (features: unknown) =>
  sessionStorage.setItem(AI_KEY, JSON.stringify({
    provider: "gemini", apiKey: "test-key", baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-3.5-flash-lite", features,
  }));

beforeEach(async () => {
  sessionStorage.clear();
  await deleteDoc("ai:features").catch(() => undefined);
});

describe("the four new features are off until they are turned on", () => {
  it("has a switch for each of them, next to the older ones", () => {
    expect(Object.keys(AI_FEATURES)).toEqual(expect.arrayContaining(["weekly", "tags", "duplicates", "translate", "write"]));
    // Not an exact set: a surface added later that also starts off belongs here too, and the selection bar
    // (lib/selection-actions.ts) is one. What matters is that each of these has a switch that starts off.
    expect([...OFF_BY_DEFAULT]).toEqual(expect.arrayContaining(["weekly", "tags", "duplicates", "translate", "selection", "write"]));
  });

  it("is off in a device that has never touched the switches", () => {
    const cfg = emptyConfig();
    for (const id of OFF_BY_DEFAULT) expect(featureOn(cfg, id), id).toBe(false);
  });

  it("keeps the older features on, so an existing install does not lose them", () => {
    const cfg = emptyConfig();
    for (const id of ["ask", "draft", "summarize", "tasks", "related"] as const) expect(featureOn(cfg, id), id).toBe(true);
  });

  it("is on once the switch is set, and off again when it is cleared", () => {
    expect(featureOn({ ...emptyConfig(), features: { weekly: true } }, "weekly")).toBe(true);
    expect(featureOn({ ...emptyConfig(), features: { weekly: false } }, "weekly")).toBe(false);
    expect(featureOn({ ...emptyConfig(), features: { ask: false } }, "ask")).toBe(false);
  });
});

describe("the switches survive a reload", () => {
  it("reads them back from the device's own record", async () => {
    stored({ weekly: true, tags: false });
    const cfg = await loadConfig();
    expect(featureOn(cfg, "weekly")).toBe(true);
    expect(featureOn(cfg, "tags")).toBe(false);
    expect(featureOn(cfg, "translate")).toBe(false);
  });

  it("takes a saved switch record over the one in the session copy", async () => {
    stored({});
    await saveAIFeatures({ duplicates: true });
    const cfg = await loadConfig();
    expect(featureOn(cfg, "duplicates")).toBe(true);
    expect(featureOn(cfg, "weekly")).toBe(false);
  });

  it("ignores a value that is not a switch", async () => {
    stored({ weekly: "yes", tags: true });
    const cfg = await loadConfig();
    expect(featureOn(cfg, "weekly")).toBe(false);
    expect(featureOn(cfg, "tags")).toBe(true);
  });
});
