-- Migration 007: Customer LLM provider keys
-- Each organization (tenant) can bring its own API key per LLM provider. Scans,
-- planning and judging for that tenant use its key instead of the server's.
-- The key is encrypted with the tenant's data key (AES-256-GCM, see
-- lib/encryption.ts); only a short hint (last 4 characters) is kept in clear.
-- Base URL and API version are configuration, not secrets.

CREATE TABLE IF NOT EXISTS tenant_llm_keys (
  tenant_id    UUID NOT NULL REFERENCES tenants(id),
  provider     TEXT NOT NULL,
  key_enc      BYTEA,
  key_iv       BYTEA,
  key_tag      BYTEA,
  key_hint     TEXT NOT NULL DEFAULT '',
  base_url     TEXT NOT NULL DEFAULT '',
  api_version  TEXT NOT NULL DEFAULT '',
  updated_by   TEXT NOT NULL DEFAULT '',
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (tenant_id, provider)
);
