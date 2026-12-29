/**
 * Applies AWS Marketplace subscription events (docs/specs/aws-marketplace, part 7).
 * AWS puts them on EventBridge in the seller account; one rule there forwards
 * them to an SQS queue, and the timer reads it.
 */

import { query } from "../db.js";
import { refreshEntitlement } from "./entitlements.js";
import { awsMarketplaceRegion } from "./register.js";

export type MarketplaceEvent = {
  source?: string;
  "detail-type"?: string;
  detail?: {
    license?: { arn?: string };
    product?: { code?: string };
    acceptor?: { accountId?: string };
  };
};

export type EventOutcome =
  | "ended"
  | "already-ended"
  | "refreshed"
  | "unknown-subscription"
  | "ignored";

// AWS writes the same license with and without the leading "arn:", so both are tried.
const arnForms = (arn: string) => {
  const bare = arn.replace(/^arn:/, "");
  return [bare, `arn:${bare}`];
};

/**
 * "License Deprovisioned" is the event that says the buyer's access is over, so
 * it ends the subscription. The agreement events carry no license and are
 * followed by it. "License Updated" means what the buyer bought changed, so it
 * is read from AWS again. Events for another listing on the same seller account
 * are skipped. Applying the same event twice changes nothing the second time.
 * A database error, or AWS not answering, throws, so the caller keeps the
 * message and it is tried again.
 */
export async function applyMarketplaceEvent(
  ev: MarketplaceEvent,
  refresh: (subscriptionId: string) => Promise<boolean> = refreshEntitlement,
): Promise<EventOutcome> {
  if (ev?.source !== "aws.agreement-marketplace") return "ignored";
  const type = String(ev["detail-type"] ?? "");
  const updated = type.startsWith("License Updated");
  if (!updated && !type.startsWith("License Deprovisioned")) return "ignored";
  const arn = ev.detail?.license?.arn;
  const code = ev.detail?.product?.code;
  if (!arn || (code && code !== process.env.AWS_MARKETPLACE_PRODUCT_CODE)) return "ignored";

  const { rows } = await query<{ id: string; status: string; aws_account_id: string }>(
    "SELECT id, status, aws_account_id FROM aws_subscriptions WHERE license_arn = ANY($1::text[])",
    [arnForms(arn)],
  );
  // The buyer's account in the event must be the one on record, when the event names one.
  const account = ev.detail?.acceptor?.accountId;
  const row = rows.find((r) => !account || r.aws_account_id === account);
  if (!row) return "unknown-subscription";
  if (row.status === "ended") return "already-ended";
  if (updated) {
    if (!(await refresh(row.id))) {
      throw new Error("subscription events: entitlement not read, will retry");
    }
    return "refreshed";
  }

  await query(
    "UPDATE aws_subscriptions SET status = 'ended', ended_at = now() WHERE id = $1 AND status <> 'ended'",
    [row.id],
  );
  return "ended";
}

export type EventQueue = {
  receive: () => Promise<Array<{ body: string; receipt: string }>>;
  remove: (receipt: string) => Promise<void>;
};

async function sqsQueue(url: string): Promise<EventQueue> {
  const { SQSClient, ReceiveMessageCommand, DeleteMessageCommand } = await import(
    "@aws-sdk/client-sqs"
  );
  const client = new SQSClient({ region: awsMarketplaceRegion() });
  return {
    receive: async () => {
      const r = await client.send(
        new ReceiveMessageCommand({ QueueUrl: url, MaxNumberOfMessages: 10, WaitTimeSeconds: 0 }),
      );
      return (r.Messages ?? []).map((m) => ({ body: m.Body ?? "", receipt: m.ReceiptHandle! }));
    },
    remove: async (receipt) => {
      await client.send(new DeleteMessageCommand({ QueueUrl: url, ReceiptHandle: receipt }));
    },
  };
}

// ponytail: at most 50 events per tick. A backlog after downtime drains over the next ticks.
const MAX_BATCHES_PER_TICK = 5;

/**
 * Reads the queue and applies each event. A message is removed only after its
 * event was applied, so one that fails stays in the queue and comes back. Does
 * nothing when no queue is configured. Returns how many messages were removed.
 */
export async function drainSubscriptionEvents(queue?: EventQueue): Promise<number> {
  const url = process.env.AWS_MARKETPLACE_EVENTS_QUEUE_URL;
  if (!queue && !url) return 0;
  const q = queue ?? (await sqsQueue(url!));
  let applied = 0;
  for (let batch = 0; batch < MAX_BATCHES_PER_TICK; batch++) {
    const messages = await q.receive();
    if (messages.length === 0) break;
    let removedInBatch = 0;
    for (const m of messages) {
      let ev: MarketplaceEvent | null = null;
      try {
        ev = JSON.parse(m.body);
      } catch {
        // Not an event. Keeping it would only make it come back forever.
      }
      try {
        const outcome = ev ? await applyMarketplaceEvent(ev) : "ignored";
        if (outcome !== "ignored") {
          console.log(`[aws-marketplace] ${ev?.["detail-type"]}: ${outcome}`);
        }
        await q.remove(m.receipt);
        applied++;
        removedInBatch++;
      } catch (e) {
        console.error(`[aws-marketplace] event kept for retry: ${(e as Error)?.message ?? "error"}`);
      }
    }
    // Every message of this batch failed: asking again now would only return them again.
    if (removedInBatch === 0) break;
  }
  return applied;
}
