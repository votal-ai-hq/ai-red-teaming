-- Migration 008: AWS Marketplace subscriptions and usage
-- Read and written only when AWS_MARKETPLACE_ENABLED=true. An organization
-- (tenant) with no row in aws_subscriptions is a direct customer and nothing
-- changes for it.
--
-- Safe to run more than once: run it by hand in the SQL editor first; the
-- server's own run at start-up then changes nothing.

-- One row per subscription a buyer makes on AWS Marketplace. Created 'pending'
-- when the buyer arrives from AWS, before they have an account here, so
-- tenant_id stays NULL until they sign in and it is linked.
CREATE TABLE IF NOT EXISTS aws_subscriptions (
  id            UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  -- The buyer's AWS account. Not unique: one account can hold several subscriptions.
  aws_account_id TEXT NOT NULL CHECK (aws_account_id ~ '^[0-9]{12}$'),
  -- AWS's identifier for this subscription.
  license_arn   TEXT NOT NULL UNIQUE,
  -- Which listing it came from.
  product_code  TEXT,
  tenant_id     UUID REFERENCES tenants(id) ON DELETE SET NULL,
  status        TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'ended')),
  -- For follow-up when sign-up is abandoned.
  contact_email TEXT,
  -- What the buyer bought, as last read from AWS: { "<dimension>": <quantity> }.
  -- Kept as JSON so a change to the listing's units needs no schema change.
  entitlements  JSONB NOT NULL DEFAULT '{}'::jsonb,
  term_ends_at  TIMESTAMPTZ,
  entitlement_checked_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  linked_at     TIMESTAMPTZ,
  ended_at      TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_aws_subscriptions_tenant ON aws_subscriptions(tenant_id);

-- One row per unit of usage to bill through AWS. The server sums the rows of
-- each finished clock hour and reports the sum once; AWS identifies a report by
-- subscription, dimension and hour, so a retry of the same hour can't bill
-- twice. outcome NULL means not reported yet.
CREATE TABLE IF NOT EXISTS aws_usage_records (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  subscription_id UUID NOT NULL REFERENCES aws_subscriptions(id) ON DELETE CASCADE,
  -- The pricing dimension on the listing.
  dimension       TEXT NOT NULL,
  quantity        INTEGER NOT NULL DEFAULT 1 CHECK (quantity > 0),
  used_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- What the usage was for (a run id). Unique, so the same run is never counted twice.
  source_ref      TEXT UNIQUE,
  outcome         TEXT CHECK (outcome IN ('reported', 'not-subscribed', 'expired')),
  reported_at     TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS idx_aws_usage_pending ON aws_usage_records(used_at) WHERE outcome IS NULL;
