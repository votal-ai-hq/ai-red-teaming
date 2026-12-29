/**
 * Decides whether an organization may start a run (docs/specs/aws-marketplace, part 2).
 *
 * An organization with no AWS Marketplace subscription is a direct customer and
 * is always allowed. One that came from AWS is allowed only while a subscription
 * of its is active.
 */

import { isDbConfigured, queryWithRetry } from "../db.js";

/** Everything AWS Marketplace sits behind this switch. Off: none of its tables are read. */
export function isAwsMarketplaceEnabled(): boolean {
  return process.env.AWS_MARKETPLACE_ENABLED === "true";
}

export const RUN_ACCESS_DENIED_CODE = "AWS_SUBSCRIPTION_INACTIVE";
export const RUN_ACCESS_DENIED_MESSAGE =
  "This organization has no active AWS Marketplace subscription, so new scans can't start. " +
  "Subscribe again in AWS Marketplace to continue. Past scans and reports are still available.";

export type RunAccess =
  | { allowed: true; awsCustomer: boolean }
  | { allowed: false; reason: string; code: string };

/** The rule itself: rows in, answer out. No database, so it can be tested on its own. */
export function decideRunAccess(rows: ReadonlyArray<{ status: string }>): RunAccess {
  if (rows.length === 0) return { allowed: true, awsCustomer: false };
  if (rows.some((r) => r.status === "active")) return { allowed: true, awsCustomer: true };
  return { allowed: false, reason: RUN_ACCESS_DENIED_MESSAGE, code: RUN_ACCESS_DENIED_CODE };
}

/**
 * Reads the organization's subscriptions and applies the rule. With the switch
 * off, no database or no organization (local instance), everyone is a direct
 * customer. A database error throws: the caller must not start the run.
 */
export async function getRunAccess(tenantId: string | undefined | null): Promise<RunAccess> {
  if (!isAwsMarketplaceEnabled() || !isDbConfigured() || !tenantId) {
    return { allowed: true, awsCustomer: false };
  }
  const { rows } = await queryWithRetry<{ status: string }>(
    "SELECT status FROM aws_subscriptions WHERE tenant_id = $1",
    [tenantId],
  );
  return decideRunAccess(rows);
}
