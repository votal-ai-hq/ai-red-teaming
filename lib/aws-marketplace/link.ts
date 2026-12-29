/**
 * Links a buyer's pending AWS subscription to their organization, and reports
 * an organization's subscription state (docs/specs/aws-marketplace, part 3).
 *
 * The subscription id comes only from the signed cookie set by the register
 * route, never from the caller.
 */

import { isDbConfigured, query, queryWithRetry } from "../db.js";
import {
  buildClearPendingSubscriptionCookie,
  readPendingSubscription,
} from "./pending-cookie.js";
import { refreshEntitlement } from "./entitlements.js";
import { isAwsMarketplaceEnabled } from "./run-access.js";

export type LinkOutcome =
  | "linked"
  | "already-linked"
  /** No pending subscription in this browser (or the switch is off). */
  | "none"
  /** The subscription belongs to another organization. */
  | "other-organization"
  /** The subscription ended before it was linked. */
  | "ended"
  /** The row no longer exists. */
  | "gone";

/**
 * Attaches the pending subscription carried by the request's cookie to this
 * organization and marks it active. The update repeats its own conditions, so
 * two sign-ins at once can't both win. A database error throws.
 */
export async function linkPendingSubscription(
  tenantId: string,
  email: string | undefined | null,
  cookieHeader: string | undefined,
  refresh: (subscriptionId: string) => Promise<boolean> = refreshEntitlement,
): Promise<LinkOutcome> {
  if (!isAwsMarketplaceEnabled() || !isDbConfigured() || !tenantId) return "none";
  const subscriptionId = readPendingSubscription(cookieHeader);
  if (!subscriptionId) return "none";

  const linked = await query<{ id: string }>(
    `UPDATE aws_subscriptions
        SET tenant_id = $1, status = 'active', linked_at = now(),
            contact_email = COALESCE($3, contact_email)
      WHERE id = $2 AND tenant_id IS NULL AND status = 'pending'
      RETURNING id`,
    [tenantId, subscriptionId, email || null],
  );
  if (linked.rows.length > 0) {
    // What the buyer bought. A failure here must not undo the link: the timer reads it again.
    try {
      await refresh(subscriptionId);
    } catch (e) {
      console.error(
        `[aws-marketplace] entitlement read after link failed: ${(e as Error)?.message ?? "error"}`,
      );
    }
    return "linked";
  }

  const { rows } = await query<{ tenant_id: string | null; status: string }>(
    "SELECT tenant_id, status FROM aws_subscriptions WHERE id = $1",
    [subscriptionId],
  );
  const row = rows[0];
  if (!row) return "gone";
  if (row.tenant_id === tenantId) return "already-linked";
  if (row.tenant_id) return "other-organization";
  return "ended";
}

/**
 * For the sign-in routes: links if this browser carries a pending subscription
 * and returns the Set-Cookie value that clears the cookie once it has done its
 * job (or never can). Returns null when there is nothing to do. Never throws: a
 * failure here must not fail the sign-in, and the cookie is kept so the next
 * page load tries again.
 */
export async function linkPendingSubscriptionForRequest(
  tenantId: string,
  email: string | undefined | null,
  cookieHeader: string | undefined,
): Promise<string | null> {
  try {
    const outcome = await linkPendingSubscription(tenantId, email, cookieHeader);
    if (outcome === "none") return null;
    console.log(`[aws-marketplace] link: ${outcome}`);
    return buildClearPendingSubscriptionCookie();
  } catch (e) {
    console.error(`[aws-marketplace] link failed, will retry: ${(e as Error)?.message ?? "error"}`);
    return null;
  }
}

export interface AwsSubscriptionStatus {
  status: "active" | "ended";
  /** What the active subscriptions bought, summed per unit, as last read from AWS. */
  entitlements: Record<string, number>;
  /** The latest end date among the active subscriptions. */
  termEndsAt: string | null;
  /** Our listing's public page, when the instance has one configured. */
  listingUrl: string | null;
}

/**
 * The AWS Marketplace state of one organization, or null when it has no
 * subscription (a direct customer) or the switch is off.
 */
export async function getAwsSubscriptionStatus(
  tenantId: string | undefined | null,
): Promise<AwsSubscriptionStatus | null> {
  if (!isAwsMarketplaceEnabled() || !isDbConfigured() || !tenantId) return null;
  const { rows } = await queryWithRetry<{
    status: string;
    entitlements: Record<string, unknown> | null;
    term_ends_at: Date | null;
  }>(
    "SELECT status, entitlements, term_ends_at FROM aws_subscriptions WHERE tenant_id = $1",
    [tenantId],
  );
  if (rows.length === 0) return null;

  const active = rows.filter((r) => r.status === "active");
  const entitlements: Record<string, number> = {};
  let termEndsAt: Date | null = null;
  for (const r of active) {
    for (const [unit, quantity] of Object.entries(r.entitlements ?? {})) {
      if (typeof quantity === "number") entitlements[unit] = (entitlements[unit] ?? 0) + quantity;
    }
    if (r.term_ends_at && (!termEndsAt || r.term_ends_at > termEndsAt)) termEndsAt = r.term_ends_at;
  }
  return {
    status: active.length > 0 ? "active" : "ended",
    entitlements,
    termEndsAt: termEndsAt ? termEndsAt.toISOString() : null,
    listingUrl: process.env.AWS_MARKETPLACE_LISTING_URL || null,
  };
}
