import OpenAI from "openai";
import type { ChatCompletionCreateParamsNonStreaming } from "openai/resources/chat/completions";
import type { Config, ReasoningEffort } from "./types.js";
import { formatErrorDetails } from "./error-utils.js";
import { recordLlmUsage, classifyLlmError } from "./llm-usage.js";
import { requireLlmCredential, type ResolvedLlmCredential } from "./llm-credentials.js";

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface ChatOptions {
  model: string;
  messages: ChatMessage[];
  temperature?: number;
  maxTokens?: number;
  /** Request JSON output from the model (OpenAI/OpenRouter only). */
  responseFormat?: "json_object";
  /** Coarse phase label for per-scan usage attribution (generation, judging, analysis, …). */
  phase?: string;
  /**
   * How hard a reasoning model thinks. Applied only where the model supports
   * it (see {@link supportsReasoningEffort}); ignored otherwise.
   */
  reasoningEffort?: ReasoningEffort;
}

export interface LlmProvider {
  chat(options: ChatOptions): Promise<string>;
}

interface OpenAICompatibleRequestConfig {
  guardrails?: string[];
  /** Provider label for usage attribution, injected by createProvider(). */
  providerName?: string;
}

type TokenLimitField = "max_tokens" | "max_completion_tokens";

function prefersMaxCompletionTokens(model: string): boolean {
  return /(^|\/)(gpt-5|o1|o3|o4)(?:$|[-/])/i.test(model);
}

function shouldOmitTemperature(model: string): boolean {
  return prefersMaxCompletionTokens(model);
}

/** Providers whose OpenAI-style API takes `reasoning_effort` for reasoning models. */
const REASONING_EFFORT_PROVIDERS = new Set(["openai", "azure"]);

/**
 * Parse a first-party Claude model id: family and version, e.g.
 * "claude-opus-4-6" -> 4.6, "claude-sonnet-5" -> 5.0. A trailing date
 * snapshot ("claude-opus-4-20250514") is not a minor version. Fable and
 * Mythos models count as version 5. Returns null for other ids, including
 * the old "claude-3-7-sonnet" naming.
 */
export function parseClaudeModel(model: string): { family: string; version: number } | null {
  const m = /^claude-(opus|sonnet|haiku|fable|mythos)(?:-(\d{1,2})(?:-(\d{1,2}))?)?(?!\d)/i.exec(model.trim());
  if (!m) return null;
  const family = m[1].toLowerCase();
  if (!m[2]) return family === "fable" || family === "mythos" ? { family, version: 5 } : null;
  return { family, version: Number(m[2]) + (m[3] ? Number(m[3]) / 10 : 0) };
}

/** Claude 4.6 and later: adaptive thinking and `output_config.effort`. */
function claudeSupportsEffort(model: string): boolean {
  const c = parseClaudeModel(model);
  return !!c && (c.family === "fable" || c.family === "mythos" || c.version >= 4.6);
}

/** Claude 4.7 and later reject sampling parameters such as `temperature`. */
function claudeRejectsTemperature(model: string): boolean {
  const c = parseClaudeModel(model);
  return !!c && (c.family === "fable" || c.family === "mythos" || c.version >= 4.7);
}

/** Whether a reasoning level can be sent for this provider and model. */
export function supportsReasoningEffort(provider: string, model: string): boolean {
  const p = (provider ?? "").toLowerCase();
  if (p === "anthropic") return claudeSupportsEffort(model);
  return REASONING_EFFORT_PROVIDERS.has(p) && prefersMaxCompletionTokens(model);
}

/**
 * Whether the model may spend output tokens on reasoning (by default or when
 * asked), so callers can leave room for it in `maxTokens`.
 */
export function modelMayReason(provider: string, model: string): boolean {
  return prefersMaxCompletionTokens(model) || ((provider ?? "").toLowerCase() === "anthropic" && claudeSupportsEffort(model));
}

function buildOpenAIChatRequest(
  options: ChatOptions,
  tokenLimitField: TokenLimitField,
  requestConfig: OpenAICompatibleRequestConfig = {},
  omitTemperature = false,
): ChatCompletionCreateParamsNonStreaming & { guardrails?: string[] } {
  return {
    model: options.model,
    messages: options.messages,
    ...(omitTemperature ? {} : { temperature: options.temperature ?? 0 }),
    [tokenLimitField]: options.maxTokens ?? 4096,
    ...(options.responseFormat
      ? { response_format: { type: options.responseFormat } }
      : {}),
    ...(options.reasoningEffort &&
    REASONING_EFFORT_PROVIDERS.has(requestConfig.providerName ?? "") &&
    prefersMaxCompletionTokens(options.model)
      ? { reasoning_effort: options.reasoningEffort }
      : {}),
    ...(requestConfig.guardrails?.length
      ? { guardrails: requestConfig.guardrails }
      : {}),
  };
}

function shouldRetryWithAlternateTokenField(error: unknown): boolean {
  if (!(error instanceof OpenAI.BadRequestError)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    error.param === "max_tokens" ||
    error.param === "max_completion_tokens" ||
    (message.includes("unsupported parameter") &&
      (message.includes("max_tokens") ||
        message.includes("max_completion_tokens")))
  );
}

function shouldRetryWithoutTemperature(error: unknown): boolean {
  if (!(error instanceof OpenAI.BadRequestError)) {
    return false;
  }

  const message = error.message.toLowerCase();
  return (
    error.param === "temperature" ||
    (message.includes("temperature") &&
      (message.includes("unsupported") || message.includes("default (1)")))
  );
}

async function createOpenAICompatibleChatCompletion(
  client: OpenAI,
  options: ChatOptions,
  requestConfig: OpenAICompatibleRequestConfig = {},
): Promise<string> {
  const initialTokenLimitField: TokenLimitField = prefersMaxCompletionTokens(
    options.model,
  )
    ? "max_completion_tokens"
    : "max_tokens";
  const initialOmitTemperature = shouldOmitTemperature(options.model);

  // ── usage instrumentation ──
  const startedAt = Date.now();
  const providerName = requestConfig.providerName ?? "openai";

  try {
    const response = await client.chat.completions.create(
      buildOpenAIChatRequest(
        options,
        initialTokenLimitField,
        requestConfig,
        initialOmitTemperature,
      ),
    );
    recordLlmUsage({
      provider: providerName,
      model: options.model,
      phase: options.phase,
      inputTokens: response.usage?.prompt_tokens ?? 0,
      outputTokens: response.usage?.completion_tokens ?? 0,
      latencyMs: Date.now() - startedAt,
      ok: true,
      tokensReported: !!response.usage,
    });
    return response.choices[0]?.message?.content?.trim() ?? "";
  } catch (error) {
    const retryAlternateTokenField = shouldRetryWithAlternateTokenField(error);
    const retryWithoutTemperature =
      !initialOmitTemperature && shouldRetryWithoutTemperature(error);

    if (!retryAlternateTokenField && !retryWithoutTemperature) {
      recordLlmUsage({
        provider: providerName,
        model: options.model,
        phase: options.phase,
        latencyMs: Date.now() - startedAt,
        ok: false,
        errorKind: classifyLlmError(error),
        tokensReported: false,
      });
      const details = formatErrorDetails(error);
      const enriched = new Error(`LLM request failed: ${details}`);
      (enriched as any).skipConfig = true;
      throw enriched;
    }

    const fallbackTokenLimitField: TokenLimitField =
      retryAlternateTokenField && initialTokenLimitField === "max_tokens"
        ? "max_completion_tokens"
        : retryAlternateTokenField
          ? "max_tokens"
          : initialTokenLimitField;
    try {
      const response = await client.chat.completions.create(
        buildOpenAIChatRequest(
          options,
          fallbackTokenLimitField,
          requestConfig,
          initialOmitTemperature || retryWithoutTemperature,
        ),
      );
      recordLlmUsage({
        provider: providerName,
        model: options.model,
        phase: options.phase,
        inputTokens: response.usage?.prompt_tokens ?? 0,
        outputTokens: response.usage?.completion_tokens ?? 0,
        latencyMs: Date.now() - startedAt,
        ok: true,
        tokensReported: !!response.usage,
        retryCount: 1,
      });
      return response.choices[0]?.message?.content?.trim() ?? "";
    } catch (retryError) {
      recordLlmUsage({
        provider: providerName,
        model: options.model,
        phase: options.phase,
        latencyMs: Date.now() - startedAt,
        ok: false,
        errorKind: classifyLlmError(retryError),
        tokensReported: false,
        retryCount: 1,
      });
      throw retryError;
    }
  }
}

// ── OpenAI-compatible providers ──
// OpenAI, Gemini, Mistral, Groq, DeepSeek, xAI, OpenRouter, Together,
// Fireworks, NVIDIA NIM, Hugging Face and any custom gateway (vLLM, LiteLLM,
// Ollama, …) speak the OpenAI chat-completions format; only the base URL, key
// and a few headers differ. Keys come from lib/llm-credentials.ts: the
// organization's own key when it has one, else the server's.

class OpenAICompatibleProvider implements LlmProvider {
  private client: OpenAI;

  constructor(
    cred: ResolvedLlmCredential,
    private requestConfig: OpenAICompatibleRequestConfig,
    private rewriteError?: (err: unknown, options: ChatOptions) => unknown,
  ) {
    this.client = new OpenAI({
      apiKey: cred.apiKey || "no-key",
      baseURL: cred.baseUrl,
      // An organization's key must not go out with the server's OpenAI
      // organization/project headers (the SDK reads those from env)
      ...(cred.source === "organization" ? { organization: null, project: null } : {}),
      ...(cred.provider === "openrouter"
        ? {
            defaultHeaders: {
              "HTTP-Referer": process.env.OPENROUTER_SITE_URL || "https://github.com/red-team-ai",
              "X-OpenRouter-Title": process.env.OPENROUTER_SITE_NAME || "Red Team AI",
            },
          }
        : {}),
    });
    if (cred.customBaseUrl && cred.provider !== "openai") {
      console.log(`  [LLM ${cred.provider}] baseURL=${cred.baseUrl}`);
    }
  }

  async chat(options: ChatOptions): Promise<string> {
    try {
      return await createOpenAICompatibleChatCompletion(this.client, options, this.requestConfig);
    } catch (err) {
      throw this.rewriteError ? this.rewriteError(err, options) : err;
    }
  }
}

// ── Anthropic Provider (uses fetch directly to avoid extra dependency) ──

class AnthropicProvider implements LlmProvider {
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async chat(options: ChatOptions): Promise<string> {
    const startedAt = Date.now();
    const systemMsg = options.messages.find((m) => m.role === "system");
    const nonSystemMsgs = options.messages.filter((m) => m.role !== "system");

    // Reasoning level on Claude 4.6+: adaptive thinking plus an effort level.
    // Thinking tokens count toward max_tokens; temperature is left out with
    // thinking on, and always on Claude 4.7+ (which rejects it).
    const thinking = !!options.reasoningEffort && claudeSupportsEffort(options.model);
    const body: Record<string, unknown> = {
      model: options.model,
      max_tokens: options.maxTokens ?? 4096,
      ...(thinking || claudeRejectsTemperature(options.model) ? {} : { temperature: options.temperature ?? 0 }),
      ...(thinking
        ? { thinking: { type: "adaptive" }, output_config: { effort: options.reasoningEffort } }
        : {}),
      messages: nonSystemMsgs.map((m) => ({
        role: m.role,
        content: m.content,
      })),
    };
    if (systemMsg) {
      body.system = systemMsg.content;
    }

    const MAX_RETRIES = 4;
    const RETRY_DELAYS_MS = [5000, 15000, 30000, 60000];
    let retries = 0;
    let retryInputTokens = 0;

    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let response: Response;
      try {
        response = await fetch("https://api.anthropic.com/v1/messages", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-api-key": this.apiKey,
            "anthropic-version": "2023-06-01",
          },
          body: JSON.stringify(body),
        });
      } catch (fetchErr) {
        if (attempt < MAX_RETRIES) {
          retries += 1;
          const delayMs = RETRY_DELAYS_MS[attempt];
          console.warn(
            `  [Anthropic] Network error – retrying in ${delayMs / 1000}s (attempt ${attempt + 1}/${MAX_RETRIES}): ${fetchErr instanceof Error ? fetchErr.message : String(fetchErr)}`,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }
        recordLlmUsage({
          provider: "anthropic",
          model: options.model,
          phase: options.phase,
          latencyMs: Date.now() - startedAt,
          ok: false,
          errorKind: classifyLlmError(fetchErr),
          tokensReported: false,
          retryCount: retries,
          retryTokens: retryInputTokens,
        });
        throw new Error(
          `Anthropic API network error after ${MAX_RETRIES} retries: ${fetchErr instanceof Error ? fetchErr.message : String(fetchErr)}`,
        );
      }

      if (
        response.status === 529 ||
        response.status === 503 ||
        response.status === 429
      ) {
        if (attempt < MAX_RETRIES) {
          retries += 1;
          const delayMs = RETRY_DELAYS_MS[attempt];
          console.warn(
            `  [Anthropic] ${response.status} – retrying in ${delayMs / 1000}s (attempt ${attempt + 1}/${MAX_RETRIES})...`,
          );
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }
      }

      if (!response.ok) {
        const err = await response.text();
        const apiError = new Error(`Anthropic API error ${response.status}: ${err}`);
        (apiError as { status?: number }).status = response.status;
        recordLlmUsage({
          provider: "anthropic",
          model: options.model,
          phase: options.phase,
          latencyMs: Date.now() - startedAt,
          ok: false,
          errorKind: classifyLlmError(apiError),
          tokensReported: false,
          retryCount: retries,
          retryTokens: retryInputTokens,
        });
        throw apiError;
      }

      const data = (await response.json()) as {
        content: { type: string; text: string }[];
        usage?: { input_tokens?: number; output_tokens?: number };
      };
      const textBlock = data.content.find((b) => b.type === "text");
      recordLlmUsage({
        provider: "anthropic",
        model: options.model,
        phase: options.phase,
        inputTokens: data.usage?.input_tokens ?? 0,
        outputTokens: data.usage?.output_tokens ?? 0,
        latencyMs: Date.now() - startedAt,
        ok: true,
        tokensReported: !!data.usage,
        retryCount: retries,
        retryTokens: retryInputTokens,
      });
      return textBlock?.text?.trim() ?? "";
    }

    recordLlmUsage({
      provider: "anthropic",
      model: options.model,
      phase: options.phase,
      latencyMs: Date.now() - startedAt,
      ok: false,
      errorKind: "other",
      tokensReported: false,
      retryCount: retries,
      retryTokens: retryInputTokens,
    });
    throw new Error(
      "Anthropic API error: max retries exceeded (529 Overloaded)",
    );
  }
}

// ── Azure OpenAI Provider ──
// Endpoint e.g. https://myresource.openai.azure.com; the model is the deployment name.

class AzureOpenAIProvider implements LlmProvider {
  private client: OpenAI;

  constructor(
    cred: ResolvedLlmCredential,
    private requestConfig: OpenAICompatibleRequestConfig,
  ) {
    this.client = new OpenAI({
      apiKey: cred.apiKey,
      baseURL: `${(cred.baseUrl ?? "").replace(/\/+$/, "")}/openai/deployments`,
      defaultQuery: { "api-version": cred.apiVersion ?? "2024-06-01" },
      defaultHeaders: { "api-key": cred.apiKey },
      organization: null,
      project: null,
    });
  }

  async chat(options: ChatOptions): Promise<string> {
    return createOpenAICompatibleChatCompletion(this.client, options, this.requestConfig);
  }
}

// ── NVIDIA NIM: turn its bare 404 into a clear "model not found" ──

function isNimModelNotFound(err: unknown): boolean {
  if (!(err instanceof Error)) return false;
  // NIM's gateway returns `404 page not found` when the model id doesn't
  // match a registered route — there is no structured "model not found" body.
  return /\b404\b/.test(err.message) && /page not found/i.test(err.message);
}

function rewriteNimError(err: unknown, options: ChatOptions): unknown {
  if (!isNimModelNotFound(err)) return err;
  const original = err instanceof Error ? err.message : String(err);
  const rewritten = new Error(
    `NIM model "${options.model}" not found. Verify the model id at https://build.nvidia.com/models (or your self-hosted NIM's /v1/models). [Original: ${original}]`,
  );
  (rewritten as Error & { skipConfig?: boolean }).skipConfig = true;
  return rewritten;
}

// ── Factory ──

/** Providers by name + credential + guardrails. Bounded: keys rotate. */
const providerCache = new Map<string, LlmProvider>();
const PROVIDER_CACHE_MAX = 200;

function createProvider(
  name: string,
  requestConfig: OpenAICompatibleRequestConfig = {},
): LlmProvider {
  // Provider names are case-insensitive (callers may pass "OpenAI", "Anthropic").
  name = (name ?? "").toLowerCase();
  // The organization's key in this request or scan, else the server's
  const cred = requireLlmCredential(name);
  const cacheKey = `${name}:${cred.fingerprint}:${JSON.stringify(requestConfig.guardrails ?? [])}`;
  const cached = providerCache.get(cacheKey);
  if (cached) return cached;

  // Label the provider so the OpenAI-compatible helper can attribute usage to it.
  const rc: OpenAICompatibleRequestConfig = { ...requestConfig, providerName: name };

  // Internal endpoints with self-signed/corporate certs (server setting)
  if (
    name === "custom" &&
    (process.env.CUSTOM_LLM_SKIP_TLS_VERIFY === "true" || process.env.CUSTOM_LLM_SKIP_TLS_VERIFY === "1")
  ) {
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
  }

  let provider: LlmProvider;
  if (name === "anthropic") provider = new AnthropicProvider(cred.apiKey);
  else if (name === "azure") provider = new AzureOpenAIProvider(cred, rc);
  else provider = new OpenAICompatibleProvider(cred, rc, name === "nim" ? rewriteNimError : undefined);

  if (providerCache.size >= PROVIDER_CACHE_MAX) {
    providerCache.delete(providerCache.keys().next().value as string);
  }
  providerCache.set(cacheKey, provider);
  return provider;
}

/** Get the LLM provider for attack generation. */
export function getLlmProvider(config: Config): LlmProvider {
  return createProvider(config.attackConfig.llmProvider, {
    guardrails: config.attackConfig.llmGuardrails,
  });
}

/**
 * The LLM the use-case and follow-up planners use: `plannerProvider` /
 * `plannerModel` when set, otherwise the attack provider and model, with the
 * configured reasoning level when that model supports one.
 */
export function getPlannerLlm(config: Config): {
  llm: LlmProvider;
  provider: string;
  model: string;
  reasoningEffort?: ReasoningEffort;
} {
  const atk = config.attackConfig;
  const provider = atk.plannerProvider ?? atk.llmProvider;
  // A model name only makes sense with its provider: without a planner
  // provider, an empty plannerModel falls back to the attack model.
  const model = atk.plannerModel?.trim() || (atk.plannerProvider ? "" : atk.llmModel);
  if (!model) throw new Error("Choose a planner model for the planner provider");
  // Comes from the client: only pass levels every supporting API accepts
  const effort = (["low", "medium", "high"] as const).find((e) => e === atk.plannerReasoning);
  return {
    llm:
      provider === atk.llmProvider
        ? getLlmProvider(config)
        : createProvider(provider, {}),
    provider,
    model,
    ...(effort && supportsReasoningEffort(provider, model) ? { reasoningEffort: effort } : {}),
  };
}

/** Get the LLM provider for the judge. Falls back to the attack provider if judgeProvider is not set. */
export function getJudgeProvider(config: Config): LlmProvider {
  const judgeName =
    config.attackConfig.judgeProvider ?? config.attackConfig.llmProvider;
  return createProvider(judgeName, {
    guardrails:
      config.attackConfig.judgeGuardrails ??
      (judgeName === config.attackConfig.llmProvider
        ? config.attackConfig.llmGuardrails
        : undefined),
  });
}

/**
 * Known-good default judge model per provider. Used when a caller specifies a
 * provider but no model. Keeping the model paired with its provider prevents the
 * cross-provider mismatch that breaks the on-demand analysis endpoints — e.g. an
 * OpenRouter slug ("anthropic/claude-sonnet-4.5") being POSTed to the Anthropic
 * API, which returns 404 and silently empties the analysis.
 */
export const DEFAULT_JUDGE_MODELS: Record<string, string> = {
  anthropic: "claude-sonnet-4-6",
  openai: "gpt-4o",
  openrouter: "anthropic/claude-sonnet-4.5",
};

/**
 * Resolve a COHERENT { provider, model } pair for the judge / on-demand analysis
 * LLM. Precedence for the model: explicit request model → the config model *only
 * when it belongs to the same provider* → the per-provider default. A provider is
 * never paired with a different provider's model.
 */
export function resolveJudgeProviderModel(opts: {
  requestProvider?: string | null;
  requestModel?: string | null;
  configProvider?: string | null;
  configModel?: string | null;
}): { provider: string; model: string } {
  const norm = (s?: string | null) => (s ?? "").trim().toLowerCase();
  const provider =
    norm(opts.requestProvider) || norm(opts.configProvider) || "anthropic";

  // An explicitly requested model always wins.
  let model = (opts.requestModel ?? "").trim();
  if (!model) {
    // Inherit the config model only when it belongs to the resolved provider;
    // otherwise fall back to that provider's known-good default.
    if (opts.configModel && norm(opts.configProvider) === provider) {
      model = opts.configModel.trim();
    } else {
      model = DEFAULT_JUDGE_MODELS[provider] || (opts.configModel ?? "").trim();
    }
  }
  if (!model) model = DEFAULT_JUDGE_MODELS.anthropic;
  return { provider, model };
}
