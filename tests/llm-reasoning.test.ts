import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import type { Config } from "../lib/types.js";

// Request bodies are captured locally (Anthropic: stubbed fetch; OpenAI SDK:
// a local server as its base URL); nothing leaves the process
const bodies: Record<string, unknown>[] = [];
let openaiServer: Server;
const fetchStub = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
  bodies.push(JSON.parse(String(init?.body ?? "{}")));
  if (!String(url).includes("anthropic.com")) throw new Error(`unexpected fetch to ${String(url)}`);
  const payload = { content: [{ type: "thinking", thinking: "" }, { type: "text", text: "ok" }], usage: {} };
  return new Response(JSON.stringify(payload), { status: 200, headers: { "content-type": "application/json" } });
});

const savedEnv = { ...process.env };
beforeAll(async () => {
  openaiServer = createServer((req, res) => {
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      bodies.push(JSON.parse(raw || "{}"));
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }),
      );
    });
  });
  await new Promise<void>((r) => openaiServer.listen(0, "127.0.0.1", r));
  process.env.OPENAI_API_KEY = "test-key";
  process.env.OPENAI_BASE_URL = `http://127.0.0.1:${(openaiServer.address() as AddressInfo).port}/v1`;
  process.env.ANTHROPIC_API_KEY = "test-key";
  vi.stubGlobal("fetch", fetchStub);
});
afterAll(() => {
  vi.unstubAllGlobals();
  openaiServer.close();
  process.env = savedEnv;
});
beforeEach(() => {
  bodies.length = 0;
});

const { getPlannerLlm, modelMayReason, parseClaudeModel, supportsReasoningEffort } = await import("../lib/llm-provider.js");

const config = (atk: Partial<Config["attackConfig"]> = {}): Config =>
  ({ attackConfig: { llmProvider: "openai", llmModel: "gpt-4o", ...atk } }) as Config;

describe("model capabilities", () => {
  it("parses Claude model ids", () => {
    expect(parseClaudeModel("claude-opus-4-6")).toEqual({ family: "opus", version: 4.6 });
    expect(parseClaudeModel("claude-opus-5-5")).toEqual({ family: "opus", version: 5.5 });
    expect(parseClaudeModel("claude-sonnet-5")).toEqual({ family: "sonnet", version: 5 });
    // A date snapshot is not a minor version
    expect(parseClaudeModel("claude-opus-4-20250514")).toEqual({ family: "opus", version: 4 });
    expect(parseClaudeModel("claude-fable-5-2")).toEqual({ family: "fable", version: 5.2 });
    expect(parseClaudeModel("claude-3-7-sonnet-20250219")).toBeNull();
    expect(parseClaudeModel("gpt-5")).toBeNull();
  });

  it("knows which models take a reasoning level", () => {
    expect(supportsReasoningEffort("openai", "gpt-5")).toBe(true);
    expect(supportsReasoningEffort("openai", "o3-mini")).toBe(true);
    expect(supportsReasoningEffort("azure", "gpt-5")).toBe(true);
    expect(supportsReasoningEffort("openai", "gpt-4o")).toBe(false);
    expect(supportsReasoningEffort("openrouter", "openai/gpt-5")).toBe(false);
    expect(supportsReasoningEffort("anthropic", "claude-opus-5-5")).toBe(true);
    expect(supportsReasoningEffort("anthropic", "claude-sonnet-4-6")).toBe(true);
    expect(supportsReasoningEffort("anthropic", "claude-haiku-4-5")).toBe(false);
    expect(modelMayReason("openai", "gpt-4o")).toBe(false);
    expect(modelMayReason("anthropic", "claude-opus-5-5")).toBe(true);
  });
});

describe("planner model", () => {
  it("defaults to the attack model, with no reasoning level", () => {
    const p = getPlannerLlm(config());
    expect(p).toMatchObject({ provider: "openai", model: "gpt-4o" });
    expect(p.reasoningEffort).toBeUndefined();
  });

  it("uses the planner settings and drops levels the model can't take", () => {
    expect(getPlannerLlm(config({ plannerModel: "gpt-5", plannerReasoning: "high" }))).toMatchObject({
      model: "gpt-5",
      reasoningEffort: "high",
    });
    expect(getPlannerLlm(config({ plannerReasoning: "high" })).reasoningEffort).toBeUndefined();
    // Only known levels pass through
    expect(
      getPlannerLlm(config({ plannerModel: "gpt-5", plannerReasoning: "extreme" as never })).reasoningEffort,
    ).toBeUndefined();
    // A different provider needs its own model
    expect(() => getPlannerLlm(config({ plannerProvider: "anthropic" }))).toThrow(/planner model/);
  });
});

describe("request bodies", () => {
  it("sends reasoning_effort to OpenAI reasoning models only", async () => {
    const { llm } = getPlannerLlm(config({ plannerModel: "gpt-5", plannerReasoning: "low" }));
    await llm.chat({ model: "gpt-5", messages: [{ role: "user", content: "hi" }], reasoningEffort: "low", maxTokens: 100 });
    expect(bodies[0]).toMatchObject({ model: "gpt-5", reasoning_effort: "low", max_completion_tokens: 100 });
    expect(bodies[0]).not.toHaveProperty("temperature");

    await llm.chat({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }], reasoningEffort: "low", temperature: 0.4 });
    expect(bodies[1]).not.toHaveProperty("reasoning_effort");
    expect(bodies[1]).toMatchObject({ temperature: 0.4 });
  });

  it("sends adaptive thinking and effort to Claude 4.6+, and no temperature where it's rejected", async () => {
    const { llm } = getPlannerLlm(
      config({ plannerProvider: "anthropic", plannerModel: "claude-opus-5-5", plannerReasoning: "high" }),
    );
    const text = await llm.chat({
      model: "claude-opus-5-5",
      messages: [{ role: "user", content: "hi" }],
      reasoningEffort: "high",
      temperature: 0.4,
      maxTokens: 20_000,
    });
    expect(text).toBe("ok"); // the thinking block is skipped
    expect(bodies[0]).toMatchObject({ thinking: { type: "adaptive" }, output_config: { effort: "high" }, max_tokens: 20_000 });
    expect(bodies[0]).not.toHaveProperty("temperature");

    // No reasoning level: still no temperature on Claude 4.7+ (it would be a 400)
    await llm.chat({ model: "claude-sonnet-5-5", messages: [{ role: "user", content: "hi" }], temperature: 0.4 });
    expect(bodies[1]).not.toHaveProperty("temperature");
    expect(bodies[1]).not.toHaveProperty("thinking");

    // Older models keep temperature and get no thinking parameters
    await llm.chat({ model: "claude-haiku-4-5", messages: [{ role: "user", content: "hi" }], reasoningEffort: "high", temperature: 0.4 });
    expect(bodies[2]).toMatchObject({ temperature: 0.4 });
    expect(bodies[2]).not.toHaveProperty("output_config");
  });
});
