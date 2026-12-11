import { afterEach, describe, expect, it, vi } from "vitest";
import { AIError, AI_FEATURES, emptyConfig, type AIConfig } from "./ai";
import { AI_ROLES, FEATURE_ROLE, completeFor, modelFor, modelTable } from "./ai-models";

const cfg = (over: Partial<AIConfig> = {}): AIConfig => ({ ...emptyConfig(), apiKey: "test-key", model: "chat-model", ...over });

afterEach(() => vi.unstubAllGlobals());

/** A provider that answers, and the URLs it was asked. */
const stubFetch = (status = 200, body: unknown = { candidates: [{ content: { parts: [{ text: "ok" }] } }] }) => {
  const urls: string[] = [];
  const bodies: string[] = [];
  vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
    urls.push(String(url));
    if (init?.body) bodies.push(String(init.body));
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  }));
  return { urls, bodies };
};

describe("which model each surface asks", () => {
  it("every AI feature has a role, so a new surface cannot ship without deciding what it asks", () => {
    for (const feature of Object.keys(AI_FEATURES) as (keyof typeof AI_FEATURES)[]) {
      const role = FEATURE_ROLE[feature];
      expect(role, `${feature} has no role`).toBeTruthy();
      expect(AI_ROLES[role], `${feature}'s role ${role} is not in the table`).toBeTruthy();
      expect(AI_ROLES[role].why.length, `${role} needs a reason`).toBeGreaterThan(20);
    }
  });

  it("a chat job uses the chat model, and says that is where it came from", () => {
    const choice = modelFor("ask", cfg());
    expect(choice.role).toBe("answer");
    expect(choice.model).toBe("chat-model");
    expect(choice.source).toBe("your chat model");
  });

  it("a model named for one feature wins, and only for that feature", () => {
    const c = cfg({ models: { ask: "big-model" } });
    expect(modelFor("ask", c)).toMatchObject({ model: "big-model", source: "your override" });
    // The feature beside it in the same role is untouched: the override is per feature, even though the
    // settings screen offers it per job.
    expect(modelFor("summarize", c)).toMatchObject({ model: "chat-model", source: "your chat model" });
  });

  it("an empty override is not an override", () => {
    expect(modelFor("ask", cfg({ models: { ask: "   " } })).source).toBe("your chat model");
  });

  it("semantic search reports the embedding model, not a chat model", () => {
    const choice = modelFor("hidden", cfg({ provider: "gemini" }));
    expect(choice.role).toBe("embed");
    expect(choice.model).toBe("gemini-embedding-2");
    expect(choice.source).toBe("the provider's embedding model");
  });

  it("no chat model set reads as not set rather than a guess", () => {
    expect(modelFor("ask", cfg({ model: "" }))).toMatchObject({ model: "", source: "not set" });
  });

  it("the settings table lists every feature with the model it will send", () => {
    const table = modelTable(cfg({ models: { weekly: "long-context" } }));
    expect(table).toHaveLength(Object.keys(AI_FEATURES).length);
    expect(table.find((row) => row.feature === "weekly")?.choice.model).toBe("long-context");
    expect(table.find((row) => row.feature === "ask")?.choice.model).toBe("chat-model");
    // The labels are the ones AI settings shows, not internal keys.
    expect(table.find((row) => row.feature === "ask")?.label).toBe("Ask your notes");
  });
});

describe("the resolved model is the one on the wire", () => {
  it("an override reaches the request", async () => {
    const { urls } = stubFetch();
    const { text, choice } = await completeFor("ask", cfg({ models: { ask: "gemini-2.5-pro" } }), "sys", [{ role: "user", content: "hi" }]);
    expect(text).toBe("ok");
    expect(choice.model).toBe("gemini-2.5-pro");
    expect(urls[0]).toContain("models/gemini-2.5-pro:generateContent");
  });

  it("without an override the chat model reaches the request", async () => {
    const { urls, bodies } = stubFetch(200, { choices: [{ message: { content: "ok" } }] });
    await completeFor("tags", cfg({ provider: "openai", baseUrl: "https://api.openai.com/v1", model: "gpt-4o-mini" }), "sys", [{ role: "user", content: "hi" }]);
    expect(urls[0]).toBe("https://api.openai.com/v1/chat/completions");
    expect(JSON.parse(bodies[0]).model).toBe("gpt-4o-mini");
  });

  it("a model the provider has retired is reported with the one to use instead", async () => {
    stubFetch(404, { error: { message: "models/gemini-2.5-flash is not found, update your code to use models/gemini-3.5-flash-lite" } });
    const err = await completeFor("ask", cfg({ models: { ask: "gemini-2.5-flash" } }), "sys", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(err).toBeInstanceOf(AIError);
    expect(err.suggestedModel).toBe("gemini-3.5-flash-lite");
  });

  it("a rejected key and a rate limit say what to do", async () => {
    stubFetch(401, { error: { message: "invalid key" } });
    const bad = await completeFor("ask", cfg(), "sys", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(bad.message).toContain("rejected your API key");
    stubFetch(429, { error: { message: "quota" } });
    const limited = await completeFor("ask", cfg(), "sys", [{ role: "user", content: "hi" }]).catch((e) => e);
    expect(limited.message).toContain("Rate limit");
  });
});
