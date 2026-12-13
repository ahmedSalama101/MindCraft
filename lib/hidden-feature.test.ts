import { describe, expect, it } from "vitest";
import { AI_FEATURES, featureOn, type AIConfig } from "./ai";
import { hiddenCalibration } from "./hidden-links";

const cfg = (features?: AIConfig["features"]): AIConfig => ({ provider: "openai", apiKey: "k", baseUrl: "https://api.example/v1", model: "m", remember: false, features });

describe("the hidden-links switch", () => {
  it("is a feature of its own, off until he turns it on", () => {
    expect(AI_FEATURES.hidden).toBe("Hidden links");
    expect(featureOn(cfg(), "hidden")).toBe(false);
    expect(featureOn(cfg({ hidden: false }), "hidden")).toBe(false);
    expect(featureOn(cfg({ hidden: true }), "hidden")).toBe(true);
  });

  it("draws nothing for a model whose threshold was never measured, and says why", () => {
    const unmeasured = hiddenCalibration({ provider: "openai", model: "text-embedding-3-small", indexed: 0, dims: 0, providerLabel: "OpenAI" } as never);
    expect(unmeasured.ok).toBe(false);
    if (!unmeasured.ok) expect(unmeasured.reason).toContain("not been measured");
    // A number measured on this device is what turns it on, for a model the app has no shipped row for.
    expect(hiddenCalibration({ provider: "openai", model: "text-embedding-3-small" } as never, { "openai:text-embedding-3-small": 0.71 })).toEqual({ ok: true, min: 0.71 });
    expect(hiddenCalibration(null).ok).toBe(false);
  });
});
