import { describe, it, expect, beforeAll, afterAll, beforeEach } from "vitest";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import type { Config } from "../lib/types.js";
import {
  deleteLlmKey,
  invalidateLlmKeyCache,
  keyHint,
  listLlmKeyStatus,
  loadLlmCredentialScope,
  loadStoredLlmKeys,
  requireLlmCredential,
  resolveLlmCredential,
  runWithLlmCredentials,
  saveLlmKey,
  serverKeysAllowed,
  testLlmCredential,
  validateLlmKeyInput,
  type LlmCredentialScope,
  type StoredLlmKey,
} from "../lib/llm-credentials.js";
import { getLlmProvider } from "../lib/llm-provider.js";
import { checkPermission } from "../lib/rbac.js";

const savedEnv = { ...process.env };
let dir: string;

// A local OpenAI-compatible server that records which key each call carried
const seenKeys: string[] = [];
let llmServer: Server;
let llmBase = "";

beforeAll(async () => {
  llmServer = createServer((req, res) => {
    seenKeys.push(String(req.headers.authorization ?? ""));
    req.resume();
    req.on("end", () => {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({ id: "x", object: "chat.completion", created: 0, model: "m", choices: [{ index: 0, message: { role: "assistant", content: "ok" }, finish_reason: "stop" }] }),
      );
    });
  });
  await new Promise<void>((r) => llmServer.listen(0, "127.0.0.1", r));
  llmBase = `http://127.0.0.1:${(llmServer.address() as AddressInfo).port}/v1`;
});

afterAll(() => {
  llmServer.close();
  process.env = savedEnv;
});

beforeEach(() => {
  process.env = { ...savedEnv };
  delete process.env.DATABASE_URL;
  delete process.env.PLATFORM_LLM_KEYS;
  delete process.env.MASTER_ENCRYPTION_KEY;
  for (const k of ["OPENAI_API_KEY", "OPENAI_BASE_URL", "GROQ_API_KEY", "ANTHROPIC_API_KEY", "CUSTOM_LLM_BASE_URL", "CUSTOM_LLM_API_KEY"]) {
    delete process.env[k];
  }
  dir = mkdtempSync(join(tmpdir(), "llm-keys-"));
  process.env.LLM_KEYS_PATH = join(dir, "llm-keys.json");
  invalidateLlmKeyCache();
  seenKeys.length = 0;
});

const stored = (over: Partial<StoredLlmKey>): StoredLlmKey => ({
  provider: "openai",
  apiKey: "",
  keyHint: "",
  baseUrl: "",
  apiVersion: "",
  updatedBy: "u",
  updatedAt: "",
  ...over,
});

const scopeWith = (keys: StoredLlmKey[], allowServerKeys = true): LlmCredentialScope => ({
  tenantId: "t1",
  keys: new Map(keys.map((k) => [k.provider, k])),
  allowServerKeys,
});

describe("validating what a customer enters", () => {
  it("requires a key, and keeps the stored one when none is sent", () => {
    expect(() => validateLlmKeyInput("groq", {})).toThrow(/Enter your Groq API key/);
    const existing = stored({ provider: "groq", apiKey: "gsk_stored_value_1234" });
    expect(validateLlmKeyInput("groq", {}, existing).apiKey).toBe("gsk_stored_value_1234");
    expect(validateLlmKeyInput("groq", { apiKey: "  gsk_new  " }, existing).apiKey).toBe("gsk_new");
  });

  it("rejects malformed keys and URLs", () => {
    expect(() => validateLlmKeyInput("openai", { apiKey: "sk-a b" })).toThrow(/spaces/);
    expect(() => validateLlmKeyInput("openai", { apiKey: "sk-x", baseUrl: "ftp://x" })).toThrow(/https/);
    expect(() => validateLlmKeyInput("openai", { apiKey: "sk-x", baseUrl: "https://u:p@x.com/v1" })).toThrow(/credentials/);
    expect(() => validateLlmKeyInput("openai", { apiKey: "sk-x", baseUrl: "not a url" })).toThrow(/valid URL/);
    expect(() => validateLlmKeyInput("nope", { apiKey: "x" })).toThrow(/Unknown provider/);
  });

  it("needs plain https on a hosted (database) instance", () => {
    process.env.DATABASE_URL = "postgres://x";
    expect(() => validateLlmKeyInput("custom", { baseUrl: "http://10.0.0.5/v1" })).toThrow(/https/);
    expect(validateLlmKeyInput("custom", { baseUrl: "https://gw.example.com/v1/" }).baseUrl).toBe("https://gw.example.com/v1");
  });

  it("knows which providers take a base URL, an endpoint or an API version", () => {
    expect(validateLlmKeyInput("groq", { apiKey: "k", baseUrl: "https://evil.example/v1" }).baseUrl).toBe("");
    expect(() => validateLlmKeyInput("azure", { apiKey: "k" })).toThrow(/endpoint/);
    expect(
      validateLlmKeyInput("azure", { apiKey: "k", baseUrl: "https://r.openai.azure.com", apiVersion: "2025-01-01-preview" }),
    ).toMatchObject({ apiVersion: "2025-01-01-preview" });
    expect(() =>
      validateLlmKeyInput("azure", { apiKey: "k", baseUrl: "https://r.openai.azure.com", apiVersion: "latest" }),
    ).toThrow(/API version/);
    // Self-hosted endpoints may run without a key
    expect(validateLlmKeyInput("custom", { baseUrl: "https://vllm.internal.example/v1" }).apiKey).toBe("");
    expect(() => validateLlmKeyInput("custom", { apiKey: "k" })).toThrow(/base URL/);
  });

  it("shows only the last 4 characters of long keys", () => {
    expect(keyHint("sk-proj-abcdefghijklmnop1234")).toBe("…1234");
    expect(keyHint("short")).toBe("…");
    expect(keyHint("")).toBe("");
  });
});

describe("which key a call uses", () => {
  it("uses the server's key outside the dashboard", () => {
    process.env.GROQ_API_KEY = "gsk_server";
    expect(resolveLlmCredential("groq")).toMatchObject({ apiKey: "gsk_server", source: "server", baseUrl: "https://api.groq.com/openai/v1" });
    delete process.env.GROQ_API_KEY;
    expect(resolveLlmCredential("groq")).toBeNull();
    expect(() => requireLlmCredential("groq")).toThrow(/Set GROQ_API_KEY on the server/);
  });

  it("prefers the organization's key, and falls back to the server's when allowed", () => {
    process.env.OPENAI_API_KEY = "sk-server";
    const scope = scopeWith([stored({ provider: "groq", apiKey: "gsk_org" })]);
    runWithLlmCredentials(scope, () => {
      expect(resolveLlmCredential("groq")).toMatchObject({ apiKey: "gsk_org", source: "organization" });
      expect(resolveLlmCredential("openai")).toMatchObject({ apiKey: "sk-server", source: "server" });
    });
    runWithLlmCredentials(scopeWith([], false), () => {
      expect(resolveLlmCredential("openai")).toBeNull();
      expect(() => requireLlmCredential("openai")).toThrow(/^No OpenAI API key\. Add one in Settings → LLM provider keys\.$/);
    });
  });

  it("follows PLATFORM_LLM_KEYS", () => {
    expect(serverKeysAllowed("t1")).toBe(true);
    expect(serverKeysAllowed("")).toBe(true);
    process.env.PLATFORM_LLM_KEYS = "trusted";
    expect(serverKeysAllowed("t1", true)).toBe(false);
    expect(serverKeysAllowed("t1", false)).toBe(true);
    process.env.PLATFORM_LLM_KEYS = "none";
    expect(serverKeysAllowed("t1")).toBe(false);
    expect(serverKeysAllowed("")).toBe(true); // a local instance has no organizations
  });

  it("keeps the scope across awaits and timers", async () => {
    const scope = scopeWith([stored({ provider: "groq", apiKey: "gsk_org" })]);
    const key = await runWithLlmCredentials(scope, async () => {
      await new Promise((r) => setTimeout(r, 5));
      return resolveLlmCredential("groq")?.apiKey;
    });
    expect(key).toBe("gsk_org");
    expect(resolveLlmCredential("groq")).toBeNull();
  });
});

describe("calls carry the right key", () => {
  const config = { attackConfig: { llmProvider: "openai", llmModel: "gpt-4o" } } as Config;
  const chat = () => getLlmProvider(config).chat({ model: "gpt-4o", messages: [{ role: "user", content: "hi" }] });

  it("sends each organization's own key, and the server's outside a scope", async () => {
    process.env.OPENAI_API_KEY = "sk-server";
    process.env.OPENAI_BASE_URL = llmBase;
    await chat();
    await runWithLlmCredentials(scopeWith([stored({ apiKey: "sk-org-a", baseUrl: llmBase })]), chat);
    await runWithLlmCredentials(scopeWith([stored({ apiKey: "sk-org-b", baseUrl: llmBase })]), chat);
    await chat();
    expect(seenKeys).toEqual(["Bearer sk-server", "Bearer sk-org-a", "Bearer sk-org-b", "Bearer sk-server"]);
  });
});

describe("stored keys (file store)", () => {
  it("never writes the key in clear when a master key is set, and reads it back", async () => {
    process.env.MASTER_ENCRYPTION_KEY = "a".repeat(64);
    const saved = await saveLlmKey("", "groq", { apiKey: "gsk_secret_value_9876" }, "admin");
    expect(saved).toMatchObject({ provider: "groq", keyHint: "…9876" });
    expect(saved).not.toHaveProperty("apiKey");
    const raw = readFileSync(process.env.LLM_KEYS_PATH!, "utf-8");
    expect(raw).not.toContain("gsk_secret_value_9876");
    expect(raw).toContain('"secret": "enc:');
    expect(statSync(process.env.LLM_KEYS_PATH!).mode & 0o777).toBe(0o600);
    expect((await loadStoredLlmKeys(""))[0].apiKey).toBe("gsk_secret_value_9876");
  });

  it("keeps organizations apart, updates in place and deletes", async () => {
    await saveLlmKey("t1", "openai", { apiKey: "sk-one-aaaaaaaaaaaa" }, "a");
    await saveLlmKey("t2", "openai", { apiKey: "sk-two-bbbbbbbbbbbb" }, "b");
    await saveLlmKey("t1", "openai", { baseUrl: "https://proxy.example.com/v1" }, "a");
    const t1 = await loadStoredLlmKeys("t1");
    expect(t1).toHaveLength(1);
    expect(t1[0]).toMatchObject({ apiKey: "sk-one-aaaaaaaaaaaa", baseUrl: "https://proxy.example.com/v1" });
    expect((await loadStoredLlmKeys("t2"))[0].apiKey).toBe("sk-two-bbbbbbbbbbbb");
    expect(await deleteLlmKey("t1", "openai")).toBe(true);
    expect(await deleteLlmKey("t1", "openai")).toBe(false);
    expect(await loadStoredLlmKeys("t1")).toEqual([]);
    expect(await loadStoredLlmKeys("t2")).toHaveLength(1);
    rmSync(dir, { recursive: true, force: true });
  });

  it("refreshes a cached scope after a change", async () => {
    const before = await loadLlmCredentialScope("t1");
    expect(before.keys.size).toBe(0);
    await saveLlmKey("t1", "mistral", { apiKey: "mistral-key-123456" }, "a");
    const after = await loadLlmCredentialScope("t1");
    expect(after.keys.get("mistral")?.apiKey).toBe("mistral-key-123456");
  });

  it("lists every provider's status without secrets", async () => {
    process.env.ANTHROPIC_API_KEY = "sk-ant-server";
    await saveLlmKey("t1", "groq", { apiKey: "gsk_listed_key_0000" }, "a");
    const list = await listLlmKeyStatus("t1");
    expect(list.length).toBeGreaterThanOrEqual(14);
    expect(list.find((p) => p.id === "groq")?.organizationKey).toMatchObject({ keyHint: "…0000" });
    expect(list.find((p) => p.id === "anthropic")).toMatchObject({ organizationKey: null, serverKey: true });
    expect(JSON.stringify(list)).not.toContain("gsk_listed_key_0000");
    expect(JSON.stringify(list)).not.toContain("sk-ant-server");
    process.env.PLATFORM_LLM_KEYS = "none";
    expect((await listLlmKeyStatus("t1")).find((p) => p.id === "anthropic")?.serverKey).toBe(false);
  });
});

describe("connection test", () => {
  const reply = (status: number, body: unknown = {}) =>
    (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), headers: (init?.headers ?? {}) as Record<string, string> });
      return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
  const calls: { url: string; headers: Record<string, string> }[] = [];
  beforeEach(() => {
    calls.length = 0;
  });

  it("reports a working key with its model count", async () => {
    const r = await testLlmCredential("groq", { apiKey: "gsk" }, reply(200, { data: [{}, {}, {}] }));
    expect(r).toEqual({ ok: true, status: 200, models: 3, message: "Key works: 3 models available" });
    expect(calls[0]).toMatchObject({ url: "https://api.groq.com/openai/v1/models", headers: { Authorization: "Bearer gsk" } });
  });

  it("uses each provider's own auth and endpoint", async () => {
    await testLlmCredential("anthropic", { apiKey: "sk-ant" }, reply(200, { data: [] }));
    expect(calls[0].url).toBe("https://api.anthropic.com/v1/models?limit=100");
    expect(calls[0].headers).toMatchObject({ "x-api-key": "sk-ant", "anthropic-version": "2023-06-01" });
    await testLlmCredential("openrouter", { apiKey: "or" }, reply(200, {}));
    expect(calls[1].url).toBe("https://openrouter.ai/api/v1/key");
    await testLlmCredential("azure", { apiKey: "az", baseUrl: "https://r.openai.azure.com", apiVersion: "2024-06-01" }, reply(200, {}));
    expect(calls[2].url).toBe("https://r.openai.azure.com/openai/models?api-version=2024-06-01");
    expect(calls[2].headers).toMatchObject({ "api-key": "az" });
  });

  it("explains failures without echoing the response", async () => {
    expect((await testLlmCredential("openai", { apiKey: "bad" }, reply(401, { error: "secret detail" }))).message).toBe(
      "OpenAI rejected this key (HTTP 401)",
    );
    const r = await testLlmCredential("mistral", { apiKey: "k" }, reply(500, { leak: "internal" }));
    expect(r).toMatchObject({ ok: false, status: 500 });
    expect(r.message).not.toContain("internal");
    const down = (async () => {
      throw Object.assign(new TypeError("fetch failed"), { cause: { code: "ECONNREFUSED" } });
    }) as typeof fetch;
    expect((await testLlmCredential("custom", { apiKey: "", baseUrl: "https://gw.example.com/v1" }, down)).message).toBe(
      "Could not reach gw.example.com: ECONNREFUSED",
    );
  });
});

describe("permissions", () => {
  it("lets everyone see key status and only admins change or test keys", () => {
    for (const role of ["admin", "viewer", "auditor"] as const) {
      expect(checkPermission("GET", "/api/settings/llm-keys", role)).toBe(true);
    }
    expect(checkPermission("POST", "/api/settings/llm-keys/groq", "admin")).toBe(true);
    expect(checkPermission("POST", "/api/settings/llm-keys/groq/test", "admin")).toBe(true);
    expect(checkPermission("DELETE", "/api/settings/llm-keys/groq", "admin")).toBe(true);
    expect(checkPermission("POST", "/api/settings/llm-keys/groq", "viewer")).toBe(false);
    expect(checkPermission("POST", "/api/settings/llm-keys/groq/test", "viewer")).toBe(false);
    expect(checkPermission("DELETE", "/api/settings/llm-keys/groq", "auditor")).toBe(false);
  });
});
