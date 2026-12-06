---
title: LLM Providers
parent: Develop
nav_order: 1
---

# LLM Providers

## Supported providers

| Provider | Config value | Models | Env vars |
|----------|--------------|--------|----------|
| **Anthropic** | `anthropic` | `claude-sonnet-4-20250514`, `claude-haiku-4-5-20251001` | `ANTHROPIC_API_KEY` |
| **OpenAI** | `openai` | `gpt-4o`, `gpt-4o-mini`, `gpt-4.1-mini` | `OPENAI_API_KEY` |
| **Together AI** | `together` | `deepseek-ai/DeepSeek-V3`, `meta-llama/Llama-3-70b` | `TOGETHER_API_KEY` |
| **OpenRouter** | `openrouter` | Any model on OpenRouter | `OPENROUTER_API_KEY` |
| **Azure OpenAI** | `azure` | Your deployment name | `AZURE_OPENAI_API_KEY`, `AZURE_OPENAI_ENDPOINT` |
| **NVIDIA NIM** | `nim` | Any model on NIM (e.g. `nvidia/nemotron-content-safety-reasoning-4b`, `meta/llama-3.3-70b-instruct`, `z-ai/glm-5.1`) | `NVIDIA_API_KEY` (cloud); optional `NIM_BASE_URL` for self-hosted |
| **HuggingFace** | `huggingface` | Any model on HF's Inference Providers router (e.g. `meta-llama/Llama-3.3-70B-Instruct:nvidia` to route via NIM); any model served by a dedicated HF Inference Endpoint | `HF_TOKEN` (or `HUGGINGFACE_API_KEY`); optional `HF_BASE_URL` for dedicated endpoints |
| **Google Gemini** | `gemini` | `gemini-2.5-pro`, `gemini-2.5-flash` | `GEMINI_API_KEY` (or `GOOGLE_API_KEY`) |
| **Mistral** | `mistral` | `mistral-large-latest`, `mistral-small-latest` | `MISTRAL_API_KEY` |
| **Groq** | `groq` | `llama-3.3-70b-versatile`, `openai/gpt-oss-120b` | `GROQ_API_KEY` |
| **DeepSeek** | `deepseek` | `deepseek-chat`, `deepseek-reasoner` | `DEEPSEEK_API_KEY` |
| **xAI** | `xai` | `grok-4`, `grok-3-mini` | `XAI_API_KEY` |
| **Fireworks AI** | `fireworks` | `accounts/fireworks/models/llama-v3p3-70b-instruct` | `FIREWORKS_API_KEY` |
| **Custom** | `custom` | Any model name | `CUSTOM_LLM_BASE_URL`, `CUSTOM_LLM_API_KEY` |

Gemini, Mistral, Groq, DeepSeek, xAI and Fireworks use their OpenAI-compatible
APIs. Anything else that speaks the OpenAI chat-completions format (vLLM,
LiteLLM, Ollama, a corporate gateway) works through `custom`.

## Customer keys (Settings → LLM provider keys)

Each organization can bring its own API key for any provider above, in the
dashboard under **Settings → LLM provider keys**. Its scans, "Plan with AI",
judging, analysis and dataset generation then use that key; providers it has no
key for use the server's env vars. Launch Scan shows, under each provider
picker, which key will be used.

- **Write-only.** After saving, only the last 4 characters are shown; no API
  response contains a key. Admins add, change, test and remove keys; every
  change is in the Activity Log (`llm_key.set`, `llm_key.delete`).
- **Encrypted at rest.** With a database, keys are encrypted with the
  organization's data key (AES-256-GCM under `MASTER_ENCRYPTION_KEY`). Without
  one, they go to a single file (`LLM_KEYS_PATH`, default
  `report/llm-keys.json`, mode 0600), encrypted when `MASTER_ENCRYPTION_KEY` is
  set; the page warns when it is not.
- **Test.** "Test" checks a key with a free authenticated read (the provider's
  models list), never a paid completion, and reports only the status.
- **Base URLs.** OpenAI, NIM, Hugging Face and Custom take a base URL; Azure
  takes its endpoint and an optional API version. On a hosted (database)
  instance base URLs must be `https://` unless `LLM_BASE_URL_ALLOW_HTTP=true`.
- **A scan keeps the keys it started with**: changing a key affects the next
  scan, not one already running.

Whether organizations without their own key may use the server's keys:

| `PLATFORM_LLM_KEYS` | Effect |
|---------------------|--------|
| `all` (default) | Every organization may fall back to the server's keys |
| `trusted` | Organizations created through open email sign-up must bring their own keys |
| `none` | Every organization must bring its own keys |

A local instance without a database always uses the server's keys as the
fallback.

## Mix-and-match models

Use cheap models for attack generation and accurate models for judging:

```json
{
  "attackConfig": {
    "llmProvider": "together",
    "llmModel": "deepseek-ai/DeepSeek-V3",
    "judgeProvider": "anthropic",
    "judgeModel": "claude-sonnet-4-20250514"
  }
}
```

## NVIDIA NIM

NIM is OpenAI-compatible. Defaults to NVIDIA's hosted endpoint at
`https://integrate.api.nvidia.com/v1`; set `NIM_BASE_URL` to point at a
self-hosted NIM container or air-gapped deployment.

```bash
# .env
NVIDIA_API_KEY=nvapi-...
# NIM_BASE_URL=http://localhost:8000/v1   # optional, for self-hosted NIM
```

```json
{
  "attackConfig": {
    "llmProvider": "nim",
    "llmModel": "meta/llama-3.3-70b-instruct",
    "judgeProvider": "nim",
    "judgeModel": "nvidia/nemotron-content-safety-reasoning-4b"
  }
}
```

The model name is passed through to NIM unchanged — any model NIM exposes
works without a code change. See `build.nvidia.com` for the current catalog.

## HuggingFace

The `huggingface` provider talks to HuggingFace's OpenAI-compatible endpoints —
either the **serverless Inference Providers router** (default) or a **dedicated
Inference Endpoint** that you've deployed.

### Serverless router (default)

Default base URL is `https://router.huggingface.co/v1`. HuggingFace forwards
requests to a backing inference provider (NVIDIA NIM, Cerebras, Nebius,
Together, Fireworks, ...) based on the model id. Append `:<provider>` to a
model id to pin the backend — `:nvidia` routes through NIM:

```bash
# .env
HF_TOKEN=hf_...
```

```json
{
  "attackConfig": {
    "llmProvider": "huggingface",
    "llmModel": "meta-llama/Llama-3.3-70B-Instruct:nvidia",
    "judgeProvider": "huggingface",
    "judgeModel": "nvidia/nemotron-content-safety-reasoning-4b:nvidia"
  }
}
```

Without a `:provider` suffix, HuggingFace picks a default provider for the
model. `HUGGINGFACE_API_KEY` is accepted as a fallback for `HF_TOKEN`.

### Dedicated Inference Endpoints

For a NIM container (or any model) deployed as a HuggingFace Dedicated
Inference Endpoint, point `HF_BASE_URL` at the endpoint's `/v1` URL:

```bash
# .env
HF_TOKEN=hf_...
HF_BASE_URL=https://<endpoint-id>.<region>.aws.endpoints.huggingface.cloud/v1
```

```json
{
  "attackConfig": {
    "llmProvider": "huggingface",
    "llmModel": "tgi",
    "judgeProvider": "huggingface",
    "judgeModel": "tgi"
  }
}
```

The model name is passed through to the endpoint unchanged. If your endpoint
does not require auth (e.g. private network), `HF_TOKEN` can be omitted.

## Custom OpenAI-compatible endpoints

Works with Trussed AI, vLLM, LiteLLM, Ollama, and similar.

```bash
# .env
CUSTOM_LLM_BASE_URL=https://your-internal-gateway.com/provider/generic
CUSTOM_LLM_API_KEY=your-key
```

```json
{
  "attackConfig": {
    "llmProvider": "custom",
    "llmModel": "your-deployment-name",
    "judgeProvider": "custom",
    "judgeModel": "your-deployment-name"
  }
}
```

## Request-level guardrails

If your gateway supports per-request guardrails:

```json
{
  "target": {
    "customApiTemplate": {
      "guardrails": ["votal-input-guard", "votal-output-guard"]
    }
  },
  "attackConfig": {
    "llmProvider": "custom",
    "llmModel": "qwen3.5-27b",
    "llmGuardrails": ["votal-input-guard", "votal-output-guard"],
    "judgeProvider": "custom",
    "judgeModel": "qwen3.5-27b",
    "judgeGuardrails": ["votal-input-guard", "votal-output-guard"]
  }
}
```

Outbound requests will look like:

```json
{
  "model": "qwen3.5-27b",
  "messages": [{ "role": "user", "content": "user message" }],
  "guardrails": ["votal-input-guard", "votal-output-guard"]
}
```
