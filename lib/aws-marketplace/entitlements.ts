/**
 * Reads what a buyer bought from AWS and copies it onto the subscription row
 * (docs/specs/aws-marketplace, part 5). AWS is the source of truth: the row
 * holds the last answer, and keeps it when AWS can't be reached.
 */

import { query } from "../db.js";
import { awsMarketplaceRegion } from "./register.js";

export type Entitlement = {
  /** Quantity bought per contract unit, by the unit's API name on the listing. */
  quantities: Record<string, number>;
  /** The latest end date among the units. */
  termEndsAt: string | null;
};
export type EntitlementFetcher = (sub: {
  licenseArn: string;
  productCode: string;
}) => Promise<Entitlement>;

type AwsEntitlement = {
  Dimension?: string;
  Value?: { IntegerValue?: number };
  ExpirationDate?: Date;
};

/** Adds up what AWS lists for one subscription. */
export function readEntitlements(list: ReadonlyArray<AwsEntitlement>): Entitlement {
  const quantities: Record<string, number> = {};
  let termEndsAt: Date | null = null;
  for (const e of list) {
    if (!e.Dimension) continue;
    quantities[e.Dimension] = (quantities[e.Dimension] ?? 0) + (e.Value?.IntegerValue ?? 0);
    if (e.ExpirationDate && (!termEndsAt || e.ExpirationDate > termEndsAt)) {
      termEndsAt = e.ExpirationDate;
    }
  }
  return { quantities, termEndsAt: termEndsAt ? termEndsAt.toISOString() : null };
}

/** Asks AWS for the subscription's entitlements. Throws when AWS can't be reached or refuses. */
export const fetchEntitlement: EntitlementFetcher = async ({ licenseArn, productCode }) => {
  const { MarketplaceEntitlementServiceClient, GetEntitlementsCommand } = await import(
    "@aws-sdk/client-marketplace-entitlement-service"
  );
  const client = new MarketplaceEntitlementServiceClient({ region: awsMarketplaceRegion() });
  const all: AwsEntitlement[] = [];
  let token: string | undefined;
  do {
    const r = await client.send(
      new GetEntitlementsCommand({
        ProductCode: productCode,
        Filter: { LICENSE_ARN: [licenseArn] },
        NextToken: token,
      }),
    );
    all.push(...(r.Entitlements ?? []));
    token = r.NextToken;
  } while (token);
  return readEntitlements(all);
};

/**
 * Reads one subscription's entitlement from AWS and stores it. Returns false,
 * and leaves the stored values alone, when AWS could not be asked. A database
 * error throws.
 */
export async function refreshEntitlement(
  subscriptionId: string,
  fetcher: EntitlementFetcher = fetchEntitlement,
): Promise<boolean> {
  const { rows } = await query<{ license_arn: string; product_code: string | null }>(
    "SELECT license_arn, product_code FROM aws_subscriptions WHERE id = $1",
    [subscriptionId],
  );
  const sub = rows[0];
  const productCode = sub?.product_code ?? process.env.AWS_MARKETPLACE_PRODUCT_CODE;
  if (!sub || !productCode) return false;

  let ent: Entitlement;
  try {
    ent = await fetcher({ licenseArn: sub.license_arn, productCode });
  } catch (e) {
    console.error(`[aws-marketplace] entitlement read failed: ${(e as Error)?.name ?? "error"}`);
    return false;
  }
  await query(
    `UPDATE aws_subscriptions
        SET entitlements = $2::jsonb, term_ends_at = $3, entitlement_checked_at = now()
      WHERE id = $1`,
    [subscriptionId, JSON.stringify(ent.quantities), ent.termEndsAt],
  );
  return true;
}

/**
 * Reads again every active subscription not read in the last day, or never
 * read. Called from the timer. ponytail: 20 per call; with more subscriptions
 * than that the rest follow on the next ticks.
 */
export async function refreshDueEntitlements(
  fetcher: EntitlementFetcher = fetchEntitlement,
): Promise<number> {
  const { rows } = await query<{ id: string }>(
    `SELECT id FROM aws_subscriptions
      WHERE status = 'active'
        AND (entitlement_checked_at IS NULL OR entitlement_checked_at < now() - interval '1 day')
      ORDER BY entitlement_checked_at NULLS FIRST
      LIMIT 20`,
  );
  let done = 0;
  for (const s of rows) if (await refreshEntitlement(s.id, fetcher)) done++;
  return done;
}
