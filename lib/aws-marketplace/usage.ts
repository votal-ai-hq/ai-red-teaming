/**
 * Usage records and the report to AWS for billing (docs/specs/aws-marketplace, part 6).
 *
 * AWS identifies a usage report by subscription, dimension and hour. So usage
 * is kept one row per unit, and only a finished hour is reported, as one sum. A
 * retry sends the same hour with the same sum, which AWS answers with
 * "DuplicateRecord": the buyer is billed once.
 */

import { query } from "../db.js";
import { awsMarketplaceRegion } from "./register.js";

const HOUR = 3_600_000;
// ponytail: a row written in the last moments of an hour may commit just after it. Five minutes
// of slack before an hour counts as finished; widen it if AWS ever reports a quantity conflict.
const GRACE = 5 * 60_000;
// AWS refuses usage older than 24 hours.
const TOO_OLD = 24 * HOUR;

/**
 * Notes one unit of usage. `sourceRef` (for example a run id) makes it safe to
 * call twice: the second call adds nothing and returns false. Call it only for
 * an active subscription.
 */
export async function recordUsage(u: {
  subscriptionId: string;
  dimension: string;
  quantity?: number;
  sourceRef?: string;
}): Promise<boolean> {
  const r = await query(
    `INSERT INTO aws_usage_records (subscription_id, dimension, quantity, source_ref)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (source_ref) DO NOTHING`,
    [u.subscriptionId, u.dimension, u.quantity ?? 1, u.sourceRef ?? null],
  );
  return (r.rowCount ?? 0) > 0;
}

export type UsageBatch = {
  subscriptionId: string;
  licenseArn: string;
  accountId: string;
  dimension: string;
  /** The earliest usage in the hour. Fixed once the hour is over, so a retry sends the same one. */
  timestamp: Date;
  quantity: number;
  ids: string[];
};
export type SendResult = "Success" | "DuplicateRecord" | "CustomerNotSubscribed" | "retry";
export type UsageSender = (batches: UsageBatch[]) => Promise<SendResult[]>;

const awsKey = (arn?: string, dim?: string, t?: Date) => `${arn}|${dim}|${t?.getTime()}`;

/** Sends up to 25 records to AWS. Anything AWS did not answer for is tried again next time. */
export const sendUsageToAws: UsageSender = async (batches) => {
  const { MarketplaceMeteringClient, BatchMeterUsageCommand } = await import(
    "@aws-sdk/client-marketplace-metering"
  );
  const client = new MarketplaceMeteringClient({ region: awsMarketplaceRegion() });
  try {
    // No ProductCode: with a LicenseArn on each record, AWS says not to send one.
    const r = await client.send(
      new BatchMeterUsageCommand({
        UsageRecords: batches.map((b) => ({
          Timestamp: b.timestamp,
          Dimension: b.dimension,
          Quantity: b.quantity,
          CustomerAWSAccountId: b.accountId,
          LicenseArn: b.licenseArn,
        })),
      }),
    );
    const answers = new Map(
      (r.Results ?? []).map((x) => [
        awsKey(x.UsageRecord?.LicenseArn, x.UsageRecord?.Dimension, x.UsageRecord?.Timestamp),
        x.Status as SendResult,
      ]),
    );
    return batches.map((b) => answers.get(awsKey(b.licenseArn, b.dimension, b.timestamp)) ?? "retry");
  } catch (e) {
    console.error(`[aws-marketplace] usage report failed: ${(e as Error)?.name ?? "error"}`);
    return batches.map(() => "retry");
  }
};

/**
 * Reports every finished hour of unreported usage. For a subscription that has
 * ended, the unfinished hour is reported too, because AWS stops accepting its
 * usage an hour after it ends. Returns how many hours were settled.
 */
export async function reportDueUsage(
  send: UsageSender = sendUsageToAws,
  now = new Date(),
): Promise<number> {
  const { rows } = await query<{
    id: string;
    subscription_id: string;
    dimension: string;
    quantity: number;
    used_at: Date;
    license_arn: string;
    aws_account_id: string;
    status: string;
  }>(
    `SELECT u.id, u.subscription_id, u.dimension, u.quantity, u.used_at,
            s.license_arn, s.aws_account_id, s.status
       FROM aws_usage_records u
       JOIN aws_subscriptions s ON s.id = u.subscription_id
      WHERE u.outcome IS NULL
      ORDER BY u.used_at ASC
      LIMIT 1000`,
  );
  if (rows.length === 0) return 0;

  const settle = async (ids: string[], outcome: "reported" | "not-subscribed" | "expired") => {
    await query(
      "UPDATE aws_usage_records SET outcome = $2, reported_at = now() WHERE id = ANY($1::uuid[])",
      [ids, outcome],
    );
  };

  const batches = new Map<string, UsageBatch>();
  const expired: string[] = [];
  for (const r of rows) {
    const used = new Date(r.used_at);
    const hour = Math.floor(used.getTime() / HOUR) * HOUR;
    if (now.getTime() - used.getTime() > TOO_OLD) {
      expired.push(r.id);
      continue;
    }
    const finished = hour + HOUR + GRACE <= now.getTime();
    if (!finished && r.status !== "ended") continue;
    const key = `${r.subscription_id}|${r.dimension}|${hour}`;
    const b = batches.get(key);
    if (b) {
      b.quantity += r.quantity;
      b.ids.push(r.id);
    } else {
      batches.set(key, {
        subscriptionId: r.subscription_id,
        licenseArn: r.license_arn,
        accountId: r.aws_account_id,
        dimension: r.dimension,
        timestamp: used, // rows come oldest first
        quantity: r.quantity,
        ids: [r.id],
      });
    }
  }
  if (expired.length > 0) {
    console.error(
      `[aws-marketplace] ${expired.length} usage records are older than 24h and can no longer be billed`,
    );
    await settle(expired, "expired");
  }

  let settled = 0;
  const due = [...batches.values()];
  for (let i = 0; i < due.length; i += 25) {
    const chunk = due.slice(i, i + 25);
    const results = await send(chunk);
    for (const [n, b] of chunk.entries()) {
      const result = results[n];
      if (result === "Success" || result === "DuplicateRecord") {
        await settle(b.ids, "reported");
        settled++;
      } else if (result === "CustomerNotSubscribed") {
        // AWS no longer knows this buyer as subscribed: the subscription is over.
        await query(
          "UPDATE aws_subscriptions SET status = 'ended', ended_at = now() WHERE id = $1 AND status <> 'ended'",
          [b.subscriptionId],
        );
        await settle(b.ids, "not-subscribed");
        settled++;
      }
    }
  }
  return settled;
}
