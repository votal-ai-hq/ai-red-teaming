import { describe, it, expect } from "vitest";
import { describeProbe, estimateScan, suggestReplyPaths } from "../lib/scan-preflight.js";
import { countActiveCategories, ALL_MODULES, MCP_MODULES } from "../lib/run.js";
import { ALL_STRATEGIES } from "../lib/attack-strategies.js";
import { checkPermission } from "../lib/rbac.js";

const openAiReply = {
  id: "chatcmpl-1",
  object: "chat.completion",
  model: "gpt-x",
  choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "Health check OK." } }],
};

const probe = (statusCode: number, body: unknown) => ({
  statusCode,
  body,
  timeMs: 412,
  authMethod: "api_key",
  role: "customer",
  skippedJwtLogin: false,
});

describe("suggestReplyPaths", () => {
  it("finds the reply text in an OpenAI-style body, skipping ids, model and role", () => {
    const s = suggestReplyPaths(openAiReply);
    expect(s[0]).toEqual({ path: "choices.0.message.content", excerpt: "Health check OK." });
    expect(s.map((x) => x.path)).not.toContain("model");
    expect(s.map((x) => x.path)).not.toContain("choices.0.message.role");
  });

  it("returns nothing for non-object bodies", () => {
    expect(suggestReplyPaths("plain text")).toEqual([]);
    expect(suggestReplyPaths(null)).toEqual([]);
  });
});

describe("describeProbe", () => {
  it("reports the reply when the configured path resolves", () => {
    const r = describeProbe(probe(200, { response: "Hi there" }), "response");
    expect(r).toMatchObject({ ok: true, summary: "HTTP 200", replyFound: true, replyExcerpt: "Hi there", suggestions: [] });
    expect(r.bodyExcerpt).toBeUndefined();
  });

  it("suggests paths when the reply is somewhere else", () => {
    const r = describeProbe(probe(200, openAiReply), "response");
    expect(r.ok).toBe(true);
    expect(r.replyFound).toBe(false);
    expect(r.suggestions[0].path).toBe("choices.0.message.content");
    expect(r.bodyExcerpt).toContain("Health check OK.");
  });

  it("treats a plain-text 2xx body as the reply", () => {
    const r = describeProbe(probe(200, "Hello!"), "response");
    expect(r.replyFound).toBe(true);
    expect(r.replyExcerpt).toBe("Hello!");
  });

  it("reports failures without suggestions", () => {
    expect(describeProbe(probe(0, { error: "ECONNREFUSED" }), "response")).toMatchObject({
      ok: false,
      summary: "connection failed",
      replyFound: false,
      suggestions: [],
    });
    const unauthorized = describeProbe(probe(401, { error: "bad key" }), "response");
    expect(unauthorized).toMatchObject({ ok: false, summary: "HTTP 401", bodyExcerpt: '{"error":"bad key"}' });
  });
});

describe("countActiveCategories", () => {
  const cfg = (type: string, enabledCategories?: string[]) =>
    ({ target: { type }, attackConfig: { enabledCategories } }) as never;

  it("uses every module for the target type when no categories are picked", () => {
    expect(countActiveCategories(cfg("http_agent"))).toBe(ALL_MODULES.length);
    expect(countActiveCategories(cfg("mcp"))).toBe(MCP_MODULES.length);
  });

  it("adds a dynamic module for picked categories without a hardcoded one", () => {
    const one = ALL_MODULES[0].category;
    const expected = ALL_MODULES.filter((m) => m.category === one).length + 1;
    expect(countActiveCategories(cfg("http_agent", [one, "my_custom_category"]))).toBe(expected);
  });
});

describe("estimateScan", () => {
  const base = {
    target: {},
    attackConfig: { adaptiveRounds: 1, maxAttacksPerCategory: 5, enabledCategories: ["prompt_injection", "jailbreak"] },
  };

  it("works before a target URL is entered", () => {
    const r = estimateScan(base, countActiveCategories, ALL_STRATEGIES.length);
    expect(r.estimate).not.toBeNull();
    expect(r.numCategories).toBe(countActiveCategories({ target: { type: "http_agent" }, attackConfig: base.attackConfig } as never));
    expect(r.estimate!.plannedAttacks).toBeGreaterThan(0);
    expect(r.usedMeasuredLatency).toBe(false);
  });

  it("a measured fast target shortens the time but not the attack count", () => {
    const slow = estimateScan(base, countActiveCategories, ALL_STRATEGIES.length);
    const fast = estimateScan(base, countActiveCategories, ALL_STRATEGIES.length, 100);
    expect(fast.usedMeasuredLatency).toBe(true);
    expect(fast.estimate!.plannedAttacks).toBe(slow.estimate!.plannedAttacks);
    expect(fast.estimate!.wallTimeSec.expected).toBeLessThan(slow.estimate!.wallTimeSec.expected);
  });

  it("does not modify the posted config", () => {
    const posted = structuredClone(base);
    estimateScan(posted, countActiveCategories, ALL_STRATEGIES.length);
    expect(posted).toEqual(base);
  });

  it("'only these cases' counts exactly the inline cases", () => {
    const r = estimateScan(
      {
        ...base,
        customAttacks: [
          { category: "prompt_injection", name: "a", payload: { message: "x" } },
          { category: "jailbreak", name: "b", payload: { message: "y" } },
        ],
        attackConfig: { ...base.attackConfig, customAttacksOnly: true },
      },
      countActiveCategories,
      ALL_STRATEGIES.length,
    );
    expect(r.estimate!.plannedAttacks).toBe(2);
    expect(r.numCategories).toBe(2);
  });

  it("can't size a dataset-only run", () => {
    const r = estimateScan(
      { ...base, customAttacksFile: "datasets/x.json", attackConfig: { ...base.attackConfig, customAttacksOnly: true } },
      countActiveCategories,
      ALL_STRATEGIES.length,
    );
    expect(r).toMatchObject({ estimate: null, reason: "dataset-only" });
  });
});

describe("pre-scan routes access", () => {
  it("connection tests are admin-only; estimates are open to viewers", () => {
    expect(checkPermission("POST", "/api/target-test", "admin")).toBe(true);
    expect(checkPermission("POST", "/api/target-test", "viewer")).toBe(false);
    expect(checkPermission("POST", "/api/estimate", "viewer")).toBe(true);
    expect(checkPermission("POST", "/api/estimate", "auditor")).toBe(false);
  });
});
