-- Migration 006: Saved test plans (use-case planner)
-- A saved plan is a reviewed use case + threat plan + test cases that a team
-- can reload and run again (regression) or adapt. Stored as plaintext JSONB
-- like datasets: the content is synthetic test prompts and a description of
-- the application under test, not customer data.

CREATE TABLE IF NOT EXISTS saved_plans (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  tenant_id   UUID NOT NULL REFERENCES tenants(id),
  name        TEXT NOT NULL,
  industry    TEXT NOT NULL DEFAULT '',
  case_count  INTEGER NOT NULL DEFAULT 0,
  data        JSONB NOT NULL,
  created_by  TEXT NOT NULL DEFAULT '',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_saved_plans_tenant ON saved_plans(tenant_id, updated_at DESC);
