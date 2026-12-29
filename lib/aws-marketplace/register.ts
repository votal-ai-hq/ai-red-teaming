/**
 * Turns the token AWS Marketplace posts into a pending subscription row
 * (docs/specs/aws-marketplace, part 4). The token is the only input trusted,
 * and only after AWS resolves it.
 */

import { query } from "../db.js";

export type ResolvedCustomer = { awsAccountId: string; licenseArn: string; productCode: string };
export type TokenResolver = (token: string) => Promise<ResolvedCustomer>;

export const REGISTER_REJECTED_MESSAGE =
  "AWS Marketplace did not accept this sign-up link. Start again from AWS Marketplace.";
export const REGISTER_WRONG_PRODUCT_MESSAGE =
  "This sign-up link is for a different product. Start again from the Votal AI Red Teaming listing on AWS Marketplace.";

export function awsMarketplaceRegion(): string {
  return process.env.AWS_MARKETPLACE_REGION || "us-east-1";
}

/** Asks AWS who the token belongs to. Throws when AWS rejects it or cannot be reached. */
export const resolveMarketplaceToken: TokenResolver = async (token) => {
  const { MarketplaceMeteringClient, ResolveCustomerCommand } = await import(
    "@aws-sdk/client-marketplace-metering"
  );
  const client = new MarketplaceMeteringClient({ region: awsMarketplaceRegion() });
  const r = await client.send(new ResolveCustomerCommand({ RegistrationToken: token }));
  if (!r.CustomerAWSAccountId || !r.LicenseArn || !r.ProductCode) {
    throw new Error("AWS returned no account, license or product for this token");
  }
  return {
    awsAccountId: r.CustomerAWSAccountId,
    licenseArn: r.LicenseArn,
    productCode: r.ProductCode,
  };
};

export type RegisterResult =
  | { ok: true; subscriptionId: string; licenseArn: string; status: string; linked: boolean }
  | { ok: false; reason: string };

/**
 * Resolves the token and makes sure one row exists for that subscription. A
 * second visit with the same subscription keeps the existing row and its
 * status, so a refresh can't reset an active one. A database error throws.
 */
export async function registerPendingSubscription(
  token: string,
  resolve: TokenResolver = resolveMarketplaceToken,
): Promise<RegisterResult> {
  const expected = process.env.AWS_MARKETPLACE_PRODUCT_CODE;
  if (!expected) throw new Error("Missing AWS_MARKETPLACE_PRODUCT_CODE");

  let customer: ResolvedCustomer;
  try {
    customer = await resolve(token);
  } catch (e) {
    // The name only: an AWS error message can echo the token back.
    console.error(`[aws-marketplace] ResolveCustomer failed: ${(e as Error)?.name ?? "error"}`);
    return { ok: false, reason: REGISTER_REJECTED_MESSAGE };
  }
  if (customer.productCode !== expected) {
    return { ok: false, reason: REGISTER_WRONG_PRODUCT_MESSAGE };
  }

  await query(
    `INSERT INTO aws_subscriptions (aws_account_id, license_arn, product_code)
     VALUES ($1, $2, $3)
     ON CONFLICT (license_arn) DO NOTHING`,
    [customer.awsAccountId, customer.licenseArn, customer.productCode],
  );
  const { rows } = await query<{ id: string; status: string; tenant_id: string | null }>(
    "SELECT id, status, tenant_id FROM aws_subscriptions WHERE license_arn = $1",
    [customer.licenseArn],
  );
  const row = rows[0];
  if (!row) throw new Error("aws register: the subscription row could not be read back");
  return {
    ok: true,
    subscriptionId: row.id,
    licenseArn: customer.licenseArn,
    status: row.status,
    linked: !!row.tenant_id,
  };
}
