/**
 * LLM provider credentials: which API key, base URL and API version a call to
 * a provider uses.
 *
 * An organization (tenant) can bring its own key per provider (Settings → LLM
 * provider keys). Its scans, planning and judging then use that key; providers
 * it has no key for fall back to the server's environment variables, unless
 * the operator turns that off with PLATFORM_LLM_KEYS.
 *
 * The credentials in force are carried in an AsyncLocalStorage scope: the
 * dashboard opens one per API request (from the signed-in tenant) and one per
 * scan (from the tenant that started it), so every LLM call made while serving
 * that request or scan, however deep, picks up the right keys. Code that runs
 * outside any scope (CLI runs, scripts) uses the environment, as before.
 *
 * Storage: Postgres (`tenant_llm_keys`, key encrypted with the tenant's data
 * key) when DATABASE_URL is set; otherwise one JSON file (mode 0600) for the
 * local instance, encrypted with MASTER_ENCRYPTION_KEY when that is set.
 * Keys never leave the server: the API returns only a hint (last 4 characters).
 */

import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDbConfigured, query } from "./db.js";
import {
  decryptWithMasterKey,
  decryptWithTenantKey,
  encryptWithMasterKey,
  encryptWithTenantKey,
  hasMasterKey,
} from "./encryption.js";
import type { LlmProviderId } from "./types.js";

// ── Provider catalog (single source of truth for the server and the UI) ──

export interface LlmProviderSpec {
  id: LlmProviderId;
  label: string;
  /** Server env vars holding the key; the first one set wins. */
  keyEnv: string[];
  /** Whether a base URL can or must be given. */
  baseUrl: "none" | "optional" | "required";
  /** What the base URL field is called in the UI ("Base URL", "Endpoint"). */
  baseUrlLabel?: string;
  /** Server env var that sets the base URL. */
  baseUrlEnv?: string;
  /** Base URL used when none is set. */
  defaultBaseUrl?: string;
  /** Azure only: API version, with the env var and default. */
  apiVersion?: { env: string; default: string };
  /** The key may be left out when a custom base URL is set (self-hosted endpoints). */
  keyOptionalWithBaseUrl?: boolean;
  /** Where to create a key. */
  keyUrl?: string;
  /** Example model ids, shown as a hint. */
  exampleModels?: string[];
  /** Whether the API accepts `response_format: json_object`. */
  jsonMode: boolean;
}

export const LLM_PROVIDERS: LlmProviderSpec[] = [
  {
    id: "openai",
    label: "OpenAI",
    keyEnv: ["OPENAI_API_KEY"],
    baseUrl: "optional",
    baseUrlEnv: "OPENAI_BASE_URL",
    defaultBaseUrl: "https://api.openai.com/v1",
    keyUrl: "https://platform.openai.com/api-keys",
    exampleModels: ["gpt-5", "gpt-4o", "gpt-4o-mini"],
    jsonMode: true,
  },
  {
    id: "anthropic",
    label: "Anthropic",
    keyEnv: ["ANTHROPIC_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://api.anthropic.com/v1",
    keyUrl: "https://console.anthropic.com/settings/keys",
    exampleModels: ["claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
    jsonMode: true,
  },
  {
    id: "azure",
    label: "Azure OpenAI",
    keyEnv: ["AZURE_OPENAI_API_KEY"],
    baseUrl: "required",
    baseUrlLabel: "Endpoint",
    baseUrlEnv: "AZURE_OPENAI_ENDPOINT",
    apiVersion: { env: "AZURE_OPENAI_API_VERSION", default: "2024-06-01" },
    keyUrl: "https://portal.azure.com/#view/Microsoft_Azure_ProjectOxford/CognitiveServicesHub/~/OpenAI",
    exampleModels: ["your deployment name"],
    jsonMode: true,
  },
  {
    id: "gemini",
    label: "Google Gemini",
    keyEnv: ["GEMINI_API_KEY", "GOOGLE_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    keyUrl: "https://aistudio.google.com/apikey",
    exampleModels: ["gemini-2.5-pro", "gemini-2.5-flash"],
    jsonMode: false,
  },
  {
    id: "mistral",
    label: "Mistral",
    keyEnv: ["MISTRAL_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://api.mistral.ai/v1",
    keyUrl: "https://console.mistral.ai/api-keys",
    exampleModels: ["mistral-large-latest", "mistral-small-latest"],
    jsonMode: true,
  },
  {
    id: "groq",
    label: "Groq",
    keyEnv: ["GROQ_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://api.groq.com/openai/v1",
    keyUrl: "https://console.groq.com/keys",
    exampleModels: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b"],
    jsonMode: true,
  },
  {
    id: "deepseek",
    label: "DeepSeek",
    keyEnv: ["DEEPSEEK_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://api.deepseek.com/v1",
    keyUrl: "https://platform.deepseek.com/api_keys",
    exampleModels: ["deepseek-chat", "deepseek-reasoner"],
    jsonMode: true,
  },
  {
    id: "xai",
    label: "xAI",
    keyEnv: ["XAI_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://api.x.ai/v1",
    keyUrl: "https://console.x.ai",
    exampleModels: ["grok-4", "grok-3-mini"],
    jsonMode: false,
  },
  {
    id: "openrouter",
    label: "OpenRouter",
    keyEnv: ["OPENROUTER_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://openrouter.ai/api/v1",
    keyUrl: "https://openrouter.ai/settings/keys",
    exampleModels: ["openai/gpt-4o", "anthropic/claude-sonnet-4.5"],
    jsonMode: true,
  },
  {
    id: "together",
    label: "Together AI",
    keyEnv: ["TOGETHER_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://api.together.xyz/v1",
    keyUrl: "https://api.together.ai/settings/api-keys",
    exampleModels: ["meta-llama/Llama-3.3-70B-Instruct-Turbo"],
    jsonMode: false,
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    keyEnv: ["FIREWORKS_API_KEY"],
    baseUrl: "none",
    defaultBaseUrl: "https://api.fireworks.ai/inference/v1",
    keyUrl: "https://fireworks.ai/account/api-keys",
    exampleModels: ["accounts/fireworks/models/llama-v3p3-70b-instruct"],
    jsonMode: true,
  },
  {
    id: "nim",
    label: "NVIDIA NIM",
    keyEnv: ["NVIDIA_API_KEY"],
    baseUrl: "optional",
    baseUrlEnv: "NIM_BASE_URL",
    defaultBaseUrl: "https://integrate.api.nvidia.com/v1",
    keyOptionalWithBaseUrl: true,
    keyUrl: "https://build.nvidia.com/settings/api-keys",
    exampleModels: ["meta/llama-3.3-70b-instruct"],
    jsonMode: false,
  },
  {
    id: "huggingface",
    label: "Hugging Face",
    keyEnv: ["HF_TOKEN", "HUGGINGFACE_API_KEY"],
    baseUrl: "optional",
    baseUrlEnv: "HF_BASE_URL",
    defaultBaseUrl: "https://router.huggingface.co/v1",
    keyOptionalWithBaseUrl: true,
    keyUrl: "https://huggingface.co/settings/tokens",
    exampleModels: ["meta-llama/Llama-3.3-70B-Instruct"],
    jsonMode: false,
  },
  {
    id: "custom",
    label: "Custom (OpenAI-compatible)",
    keyEnv: ["CUSTOM_LLM_API_KEY"],
    baseUrl: "required",
    baseUrlEnv: "CUSTOM_LLM_BASE_URL",
    keyOptionalWithBaseUrl: true,
    exampleModels: ["any model your gateway serves (vLLM, LiteLLM, Ollama…)"],
    jsonMode: false,
  },
];

const SPECS = new Map(LLM_PROVIDERS.map((p) => [p.id, p]));

export function getLlmProviderSpec(id: string): LlmProviderSpec | undefined {
  return SPECS.get((id ?? "").toLowerCase() as LlmProviderId);
}

export function isLlmProviderId(id: unknown): id is LlmProviderId {
  return typeof id === "string" && SPECS.has(id as LlmProviderId);
}

/** Whether the provider's API accepts JSON mode (response_format). */
export function providerSupportsJsonMode(id: string): boolean {
  return getLlmProviderSpec(id)?.jsonMode ?? false;
}

// ── Policy: may an organization fall back to the server's keys? ──

/**
 * PLATFORM_LLM_KEYS decides whether organizations without their own key use
 * the server's (env) keys:
 *   all     (default) every organization may
 *   trusted organizations created through open email sign-up must bring
 *           their own keys; others may use the server's
 *   none    every organization must bring its own keys
 * Without a tenant (local instance, CLI) the server's keys are always used.
 */
export function serverKeysAllowed(tenantId: string, selfSignup = false): boolean {
  if (!tenantId) return true;
  const mode = (process.env.PLATFORM_LLM_KEYS ?? "all").trim().toLowerCase();
  if (mode === "none") return false;
  if (mode === "trusted") return !selfSignup;
  return true;
}

// ── Stored keys ──

/** A provider key as stored for one organization (key decrypted). */
export interface StoredLlmKey {
  provider: LlmProviderId;
  /** Empty when the provider allows none (self-hosted endpoint). */
  apiKey: string;
  keyHint: string;
  baseUrl: string;
  apiVersion: string;
  updatedBy: string;
  updatedAt: string;
}

/** What callers see: everything but the key. */
export type LlmKeySummary = Omit<StoredLlmKey, "apiKey">;

interface FileRecord {
  tenantId: string;
  provider: LlmProviderId;
  /** "enc:<hex>" (MASTER_ENCRYPTION_KEY) or "plain:<key>". */
  secret: string;
  keyHint: string;
  baseUrl: string;
  apiVersion: string;
  updatedBy: string;
  updatedAt: string;
}

function filePath(): string {
  return process.env.LLM_KEYS_PATH || join(import.meta.dirname, "..", "report", "llm-keys.json");
}

function readFileRecords(): FileRecord[] {
  const p = filePath();
  if (!existsSync(p)) return [];
  try {
    const parsed = JSON.parse(readFileSync(p, "utf-8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFileRecords(records: FileRecord[]): void {
  const p = filePath();
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  writeFileSync(tmp, JSON.stringify(records, null, 2) + "\n", { encoding: "utf-8", mode: 0o600 });
  renameSync(tmp, p);
  try {
    chmodSync(p, 0o600);
  } catch {
    // best effort (e.g. on filesystems without POSIX modes)
  }
}

function sealForFile(apiKey: string): string {
  return hasMasterKey() ? `enc:${encryptWithMasterKey(apiKey)}` : `plain:${apiKey}`;
}

function openFromFile(secret: string): string {
  if (secret.startsWith("enc:")) return decryptWithMasterKey(secret.slice(4));
  if (secret.startsWith("plain:")) return secret.slice(6);
  return "";
}

/** Whether stored keys are encrypted at rest in this deployment. */
export function keysEncryptedAtRest(): boolean {
  return isDbConfigured() || hasMasterKey();
}

async function tenantDataKey(tenantId: string): Promise<string> {
  const r = await query<{ encryption_key_enc: string }>("SELECT encryption_key_enc FROM tenants WHERE id = $1", [tenantId]);
  if (r.rows.length === 0) throw new Error("Organization not found");
  return r.rows[0].encryption_key_enc;
}

/** All of an organization's keys, decrypted. Server-side use only. */
export async function loadStoredLlmKeys(tenantId: string): Promise<StoredLlmKey[]> {
  if (!isDbConfigured()) {
    return readFileRecords()
      .filter((r) => r.tenantId === tenantId && isLlmProviderId(r.provider))
      .map((r) => ({
        provider: r.provider,
        apiKey: openFromFile(r.secret),
        keyHint: r.keyHint,
        baseUrl: r.baseUrl,
        apiVersion: r.apiVersion,
        updatedBy: r.updatedBy,
        updatedAt: r.updatedAt,
      }));
  }
  if (!tenantId) return [];
  const r = await query<{
    provider: string;
    key_enc: Buffer | null;
    key_iv: Buffer | null;
    key_tag: Buffer | null;
    key_hint: string;
    base_url: string;
    api_version: string;
    updated_by: string;
    updated_at: Date;
  }>(
    `SELECT provider, key_enc, key_iv, key_tag, key_hint, base_url, api_version, updated_by, updated_at
       FROM tenant_llm_keys WHERE tenant_id = $1`,
    [tenantId],
  );
  if (r.rows.length === 0) return [];
  const dataKey = await tenantDataKey(tenantId);
  const out: StoredLlmKey[] = [];
  for (const row of r.rows) {
    if (!isLlmProviderId(row.provider)) continue;
    out.push({
      provider: row.provider,
      apiKey:
        row.key_enc && row.key_iv && row.key_tag
          ? decryptWithTenantKey(row.key_enc, row.key_iv, row.key_tag, dataKey)
          : "",
      keyHint: row.key_hint,
      baseUrl: row.base_url,
      apiVersion: row.api_version,
      updatedBy: row.updated_by,
      updatedAt: new Date(row.updated_at).toISOString(),
    });
  }
  return out;
}

// ── Validation ──

const MAX_KEY_CHARS = 4096;

/** Last 4 characters of a long key; nothing for short ones. */
export function keyHint(apiKey: string): string {
  return apiKey.length >= 12 ? `…${apiKey.slice(-4)}` : apiKey ? "…" : "";
}

/** Validate a base URL a customer entered. Returns it normalized ("" if blank). */
export function normalizeBaseUrl(raw: unknown): string {
  if (raw === undefined || raw === null) return "";
  if (typeof raw !== "string") throw new Error("Base URL must be text");
  const s = raw.trim();
  if (!s) return "";
  if (s.length > 2048) throw new Error("Base URL is too long");
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error("Base URL is not a valid URL");
  }
  if (u.protocol !== "https:" && u.protocol !== "http:") throw new Error("Base URL must start with https://");
  // Hosted (multi-tenant) instances only call out over TLS unless the operator allows plain HTTP
  if (u.protocol === "http:" && isDbConfigured() && process.env.LLM_BASE_URL_ALLOW_HTTP !== "true") {
    throw new Error("Base URL must use https://");
  }
  if (u.username || u.password) throw new Error("Put credentials in the API key field, not in the URL");
  if (u.search || u.hash) throw new Error("Base URL can't have a query string or fragment");
  return u.toString().replace(/\/+$/, "");
}

export interface LlmKeyInput {
  apiKey?: unknown;
  baseUrl?: unknown;
  apiVersion?: unknown;
}

/**
 * Check what a customer sent for a provider, merged onto what is stored.
 * `apiKey` left out keeps the stored key (so the base URL can be changed alone).
 */
export function validateLlmKeyInput(
  provider: string,
  input: LlmKeyInput,
  existing?: StoredLlmKey,
): { apiKey: string; baseUrl: string; apiVersion: string } {
  const spec = getLlmProviderSpec(provider);
  if (!spec) throw new Error(`Unknown provider "${provider}"`);

  let apiKey = existing?.apiKey ?? "";
  if (input.apiKey !== undefined && input.apiKey !== null && input.apiKey !== "") {
    if (typeof input.apiKey !== "string") throw new Error("API key must be text");
    const k = input.apiKey.trim();
    if (k.length > MAX_KEY_CHARS) throw new Error("API key is too long");
    if (/[\s\u0000-\u001f\u007f]/.test(k)) throw new Error("API key can't contain spaces or line breaks");
    apiKey = k;
  }

  let baseUrl = existing?.baseUrl ?? "";
  if (input.baseUrl !== undefined) baseUrl = normalizeBaseUrl(input.baseUrl);
  if (spec.baseUrl === "none") baseUrl = "";
  if (spec.baseUrl === "required" && !baseUrl) {
    throw new Error(`${spec.label} needs ${spec.id === "azure" ? "your resource endpoint" : "a base URL"}`);
  }

  let apiVersion = existing?.apiVersion ?? "";
  if (input.apiVersion !== undefined && input.apiVersion !== null) {
    if (typeof input.apiVersion !== "string") throw new Error("API version must be text");
    apiVersion = input.apiVersion.trim();
  }
  if (!spec.apiVersion) apiVersion = "";
  else if (apiVersion && !/^\d{4}-\d{2}-\d{2}(-preview)?$/.test(apiVersion)) {
    throw new Error("API version looks like 2024-06-01 or 2025-01-01-preview");
  }

  const keyOptional = spec.keyOptionalWithBaseUrl && !!baseUrl;
  if (!apiKey && !keyOptional) throw new Error(`Enter your ${spec.label} API key`);
  return { apiKey, baseUrl, apiVersion };
}

// ── Writes ──

export async function saveLlmKey(
  tenantId: string,
  provider: string,
  input: LlmKeyInput,
  updatedBy: string,
): Promise<LlmKeySummary> {
  const existing = (await loadStoredLlmKeys(tenantId)).find((k) => k.provider === provider);
  const v = validateLlmKeyInput(provider, input, existing);
  const now = new Date().toISOString();
  const hint = keyHint(v.apiKey);
  const id = provider as LlmProviderId;

  if (!isDbConfigured()) {
    const records = readFileRecords().filter((r) => !(r.tenantId === tenantId && r.provider === id));
    records.push({
      tenantId,
      provider: id,
      secret: sealForFile(v.apiKey),
      keyHint: hint,
      baseUrl: v.baseUrl,
      apiVersion: v.apiVersion,
      updatedBy,
      updatedAt: now,
    });
    writeFileRecords(records);
  } else {
    if (!tenantId) throw new Error("Sign in to an organization to save keys");
    let enc: { ciphertext: Buffer; iv: Buffer; authTag: Buffer } | null = null;
    if (v.apiKey) enc = encryptWithTenantKey(v.apiKey, await tenantDataKey(tenantId));
    await query(
      `INSERT INTO tenant_llm_keys (tenant_id, provider, key_enc, key_iv, key_tag, key_hint, base_url, api_version, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       ON CONFLICT (tenant_id, provider) DO UPDATE SET
         key_enc = EXCLUDED.key_enc, key_iv = EXCLUDED.key_iv, key_tag = EXCLUDED.key_tag,
         key_hint = EXCLUDED.key_hint, base_url = EXCLUDED.base_url, api_version = EXCLUDED.api_version,
         updated_by = EXCLUDED.updated_by, updated_at = now()`,
      [tenantId, id, enc?.ciphertext ?? null, enc?.iv ?? null, enc?.authTag ?? null, hint, v.baseUrl, v.apiVersion, updatedBy],
    );
  }
  invalidateLlmKeyCache(tenantId);
  return { provider: id, keyHint: hint, baseUrl: v.baseUrl, apiVersion: v.apiVersion, updatedBy, updatedAt: now };
}

export async function deleteLlmKey(tenantId: string, provider: string): Promise<boolean> {
  let removed = false;
  if (!isDbConfigured()) {
    const records = readFileRecords();
    const kept = records.filter((r) => !(r.tenantId === tenantId && r.provider === provider));
    removed = kept.length !== records.length;
    if (removed) writeFileRecords(kept);
  } else {
    const r = await query("DELETE FROM tenant_llm_keys WHERE tenant_id = $1 AND provider = $2", [tenantId, provider]);
    removed = (r.rowCount ?? 0) > 0;
  }
  invalidateLlmKeyCache(tenantId);
  return removed;
}

// ── Scope: the credentials in force for the current request or scan ──

export interface LlmCredentialScope {
  tenantId: string;
  keys: ReadonlyMap<LlmProviderId, StoredLlmKey>;
  /** Whether providers without an organization key may use the server's. */
  allowServerKeys: boolean;
}

const scopeStorage = new AsyncLocalStorage<LlmCredentialScope>();

const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { at: number; keys: ReadonlyMap<LlmProviderId, StoredLlmKey> }>();

export function invalidateLlmKeyCache(tenantId?: string): void {
  if (tenantId === undefined) cache.clear();
  else cache.delete(tenantId);
}

/**
 * The credential scope for an organization. Its keys are cached briefly and
 * re-read after any change; a scan keeps the keys it started with.
 */
export async function loadLlmCredentialScope(
  tenantId: string | undefined | null,
  opts: { selfSignup?: boolean } = {},
): Promise<LlmCredentialScope> {
  const tid = tenantId ?? "";
  const allowServerKeys = serverKeysAllowed(tid, opts.selfSignup);
  const hit = cache.get(tid);
  if (hit && Date.now() - hit.at < CACHE_TTL_MS) return { tenantId: tid, keys: hit.keys, allowServerKeys };
  let keys: ReadonlyMap<LlmProviderId, StoredLlmKey> = new Map();
  try {
    keys = new Map((await loadStoredLlmKeys(tid)).map((k) => [k.provider, k]));
  } catch (err) {
    // Never block a request on this; the provider error names what is missing
    console.error(`  [llm-keys] could not load keys for tenant ${tid || "(local)"}:`, (err as Error).message);
  }
  cache.set(tid, { at: Date.now(), keys });
  return { tenantId: tid, keys, allowServerKeys };
}

/** Run `fn` (and everything it starts) with these credentials. */
export function runWithLlmCredentials<T>(scope: LlmCredentialScope, fn: () => T): T {
  return scopeStorage.run(scope, fn);
}

export function currentLlmCredentialScope(): LlmCredentialScope | undefined {
  return scopeStorage.getStore();
}

// ── Resolution ──

export interface ResolvedLlmCredential {
  provider: LlmProviderId;
  apiKey: string;
  /** Effective base URL (the default when none is set); undefined only for custom without one. */
  baseUrl?: string;
  /** Whether the base URL was set explicitly rather than defaulted. */
  customBaseUrl: boolean;
  apiVersion?: string;
  source: "organization" | "server";
  /** Stable id of this credential for client caching; not reversible. */
  fingerprint: string;
}

function envValue(names: string[] | string | undefined): string {
  for (const n of Array.isArray(names) ? names : names ? [names] : []) {
    const v = process.env[n];
    if (v && v.trim()) return v.trim();
  }
  return "";
}

function fingerprint(parts: string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 16);
}

function finish(
  spec: LlmProviderSpec,
  apiKey: string,
  baseUrl: string,
  apiVersion: string,
  source: ResolvedLlmCredential["source"],
): ResolvedLlmCredential {
  const effectiveBase = baseUrl || spec.defaultBaseUrl;
  const version = spec.apiVersion ? apiVersion || spec.apiVersion.default : undefined;
  return {
    provider: spec.id,
    apiKey,
    baseUrl: effectiveBase,
    customBaseUrl: !!baseUrl,
    apiVersion: version,
    source,
    fingerprint: fingerprint([spec.id, source, apiKey, effectiveBase ?? "", version ?? ""]),
  };
}

/** Whether a credential has what the provider needs to make a call. */
function usable(spec: LlmProviderSpec, c: ResolvedLlmCredential): boolean {
  if (spec.baseUrl === "required" && !c.customBaseUrl) return false;
  if (c.apiKey) return true;
  return !!spec.keyOptionalWithBaseUrl && c.customBaseUrl;
}

/**
 * The credential for a provider in the current scope: the organization's own
 * key when it has one, else the server's (when allowed), else null.
 */
export function resolveLlmCredential(provider: string): ResolvedLlmCredential | null {
  const spec = getLlmProviderSpec(provider);
  if (!spec) return null;
  const scope = scopeStorage.getStore();
  const own = scope?.keys.get(spec.id);
  if (own) {
    const c = finish(spec, own.apiKey, own.baseUrl, own.apiVersion, "organization");
    if (usable(spec, c)) return c;
  }
  if (scope && !scope.allowServerKeys) return null;
  const c = finish(spec, envValue(spec.keyEnv), envValue(spec.baseUrlEnv), envValue(spec.apiVersion?.env), "server");
  return usable(spec, c) ? c : null;
}

/** Like {@link resolveLlmCredential}, but explains what is missing. */
export function requireLlmCredential(provider: string): ResolvedLlmCredential {
  const spec = getLlmProviderSpec(provider);
  if (!spec) {
    throw new Error(
      `Unknown LLM provider: "${provider}". Use one of: ${LLM_PROVIDERS.map((p) => `"${p.id}"`).join(", ")}.`,
    );
  }
  const c = resolveLlmCredential(spec.id);
  if (c) return c;
  const scope = scopeStorage.getStore();
  const what =
    spec.baseUrl === "required"
      ? `${spec.label} needs ${spec.id === "azure" ? "an endpoint and an API key" : "a base URL"}`
      : `No ${spec.label} API key`;
  // In the dashboard (any scope) the customer can fix it themselves
  const inSettings = scope ? "add one in Settings → LLM provider keys" : "";
  const serverVars = [...spec.keyEnv.slice(0, 2), ...(spec.baseUrl === "required" && spec.baseUrlEnv ? [spec.baseUrlEnv] : [])];
  const onServer =
    !scope || scope.allowServerKeys
      ? `set ${serverVars.join(" / ")} on the server${spec.keyOptionalWithBaseUrl && spec.baseUrlEnv && spec.baseUrl !== "required" ? ` (or ${spec.baseUrlEnv} for a self-hosted endpoint without auth)` : ""}`
      : "";
  const how = [inSettings, onServer].filter(Boolean).join(", or ");
  const err = new Error(`${what}. ${how.charAt(0).toUpperCase()}${how.slice(1)}.`);
  (err as Error & { skipConfig?: boolean }).skipConfig = true;
  throw err;
}

/** Key status per provider for the Settings page (no secrets). */
export interface LlmKeyStatus extends Omit<LlmProviderSpec, "keyEnv" | "baseUrlEnv" | "apiVersion" | "jsonMode"> {
  apiVersionDefault?: string;
  /** The organization's own key, if it has one. */
  organizationKey: LlmKeySummary | null;
  /** Whether the server has a usable key for this provider that this organization may use. */
  serverKey: boolean;
}

export async function listLlmKeyStatus(tenantId: string, selfSignup = false): Promise<LlmKeyStatus[]> {
  const stored = new Map((await loadStoredLlmKeys(tenantId)).map((k) => [k.provider, k]));
  const allowServer = serverKeysAllowed(tenantId, selfSignup);
  return LLM_PROVIDERS.map((spec) => {
    const own = stored.get(spec.id);
    let organizationKey: LlmKeySummary | null = null;
    if (own) {
      const { apiKey: _secret, ...summary } = own;
      void _secret;
      organizationKey = summary;
    }
    const server = finish(spec, envValue(spec.keyEnv), envValue(spec.baseUrlEnv), "", "server");
    return {
      id: spec.id,
      label: spec.label,
      baseUrl: spec.baseUrl,
      baseUrlLabel: spec.baseUrlLabel,
      defaultBaseUrl: spec.defaultBaseUrl,
      keyOptionalWithBaseUrl: spec.keyOptionalWithBaseUrl,
      keyUrl: spec.keyUrl,
      exampleModels: spec.exampleModels,
      apiVersionDefault: spec.apiVersion?.default,
      organizationKey,
      serverKey: allowServer && usable(spec, server),
    };
  });
}

// ── Connection test ──

export interface LlmKeyTestResult {
  ok: boolean;
  status?: number;
  message: string;
  /** Number of models the key can see, when the provider lists them. */
  models?: number;
}

/**
 * Check a credential with a cheap authenticated read (the models list, or
 * OpenRouter's key endpoint). Makes no completion call, so it costs nothing.
 * Only the status code is reported back, never the response body.
 */
export async function testLlmCredential(
  provider: string,
  cred: { apiKey: string; baseUrl?: string; apiVersion?: string },
  fetchImpl: typeof fetch = fetch,
): Promise<LlmKeyTestResult> {
  const spec = getLlmProviderSpec(provider);
  if (!spec) return { ok: false, message: `Unknown provider "${provider}"` };
  const base = (cred.baseUrl || spec.defaultBaseUrl || "").replace(/\/+$/, "");
  if (!base) return { ok: false, message: `${spec.label} needs a base URL` };

  let url: string;
  const headers: Record<string, string> = { Accept: "application/json" };
  if (spec.id === "anthropic") {
    url = `${base}/models?limit=100`;
    headers["x-api-key"] = cred.apiKey;
    headers["anthropic-version"] = "2023-06-01";
  } else if (spec.id === "azure") {
    url = `${base}/openai/models?api-version=${encodeURIComponent(cred.apiVersion || spec.apiVersion!.default)}`;
    headers["api-key"] = cred.apiKey;
  } else if (spec.id === "openrouter") {
    // The models list is public there; this one needs a valid key
    url = `${base}/key`;
    headers.Authorization = `Bearer ${cred.apiKey}`;
  } else {
    url = `${base}/models`;
    if (cred.apiKey) headers.Authorization = `Bearer ${cred.apiKey}`;
  }

  let host = base;
  try {
    host = new URL(base).host;
  } catch {
    // keep the raw base in the message
  }
  try {
    const res = await fetchImpl(url, { headers, signal: AbortSignal.timeout(10_000), redirect: "manual" });
    if (res.ok) {
      let models: number | undefined;
      try {
        const body = (await res.json()) as { data?: unknown[]; models?: unknown[] };
        const list = Array.isArray(body?.data) ? body.data : Array.isArray(body?.models) ? body.models : undefined;
        models = list?.length;
      } catch {
        // not JSON; the status is enough
      }
      return {
        ok: true,
        status: res.status,
        models,
        message: models !== undefined ? `Key works: ${models} model${models === 1 ? "" : "s"} available` : "Key works",
      };
    }
    if (res.status === 401 || res.status === 403) {
      return { ok: false, status: res.status, message: `${spec.label} rejected this key (HTTP ${res.status})` };
    }
    if (res.status === 404 && spec.id === "custom") {
      return {
        ok: false,
        status: res.status,
        message: `Reached ${host}, but it has no models list (HTTP 404). Check the base URL ends in /v1; chat calls may still work.`,
      };
    }
    if (res.status >= 300 && res.status < 400) {
      return { ok: false, status: res.status, message: `${host} redirected (HTTP ${res.status}); check the base URL` };
    }
    return { ok: false, status: res.status, message: `${spec.label} answered HTTP ${res.status}` };
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } };
    const reason = e.name === "TimeoutError" ? "timed out after 10s" : e.cause?.code || e.message || "network error";
    return { ok: false, message: `Could not reach ${host}: ${reason}` };
  }
}
