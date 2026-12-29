import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../lib/db.js", () => ({ isDbConfigured: () => true, query: db.query }));

import {
  recordUsage,
  reportDueUsage,
  type SendResult,
  type UsageBatch,
} from "../lib/aws-marketplace/usage.js";

const NOW = new Date("2027-01-10T12:30:00Z");
const usage = (id: string, usedAt: string, over: Record<string, unknown> = {}) => ({
  id,
  subscription_id: "sub-1",
  dimension: "extra_run",
  quantity: 1,
  used_at: new Date(usedAt),
  license_arn: "arn:l-1",
  aws_account_id: "110106167239",
  status: "active",
  ...over,
});
/** First call returns the pending rows; every later call (settle, end) succeeds. */
const pending = (rows: unknown[]) => {
  db.query.mockReset();
  db.query.mockResolvedValueOnce({ rows }).mockResolvedValue({ rows: [], rowCount: 1 });
};
const sender = (...answers: SendResult[]) => {
  const sent: UsageBatch[][] = [];
  const send = vi.fn(async (batches: UsageBatch[]) => {
    sent.push(batches);
    return batches.map((_, i) => answers[i] ?? answers[answers.length - 1]);
  });
  return { send, sent };
};
const settles = () =>
  db.query.mock.calls
    .filter(([sql]) => String(sql).includes("UPDATE aws_usage_records"))
    .map(([, params]) => ({ ids: params[0], outcome: params[1] }));

beforeEach(() => {
  db.query.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("recordUsage", () => {
  it("adds one row and returns true", async () => {
    db.query.mockResolvedValue({ rows: [], rowCount: 1 });
    expect(await recordUsage({ subscriptionId: "sub-1", dimension: "extra_run", sourceRef: "run-1" })).toBe(true);
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toContain("ON CONFLICT (source_ref) DO NOTHING");
    expect(params).toEqual(["sub-1", "extra_run", 1, "run-1"]);
  });

  it("adds nothing and returns false for the same run again", async () => {
    db.query.mockResolvedValue({ rows: [], rowCount: 0 });
    expect(await recordUsage({ subscriptionId: "sub-1", dimension: "extra_run", sourceRef: "run-1" })).toBe(false);
  });

  it("throws on any other database error", async () => {
    db.query.mockRejectedValue(new Error("db down"));
    await expect(recordUsage({ subscriptionId: "sub-1", dimension: "extra_run" })).rejects.toThrow("db down");
  });
});

describe("reportDueUsage", () => {
  it("returns 0 and sends nothing when there is no unreported usage", async () => {
    pending([]);
    const { send } = sender("Success");
    expect(await reportDueUsage(send, NOW)).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("does not send an hour that is not finished", async () => {
    pending([usage("u1", "2027-01-10T12:10:00Z")]);
    const { send } = sender("Success");
    expect(await reportDueUsage(send, NOW)).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it("waits five minutes after the hour ends", async () => {
    pending([usage("u1", "2027-01-10T11:10:00Z")]);
    const { send } = sender("Success");
    expect(await reportDueUsage(send, new Date("2027-01-10T12:04:59Z"))).toBe(0);
    pending([usage("u1", "2027-01-10T11:10:00Z")]);
    expect(await reportDueUsage(send, new Date("2027-01-10T12:05:00Z"))).toBe(1);
  });

  it("sends one sum per subscription, unit and finished hour, with the earliest time", async () => {
    pending([
      usage("u1", "2027-01-10T10:05:00Z"),
      usage("u2", "2027-01-10T10:50:00Z", { quantity: 2 }),
      usage("u3", "2027-01-10T11:20:00Z"),
      usage("u4", "2027-01-10T10:30:00Z", { subscription_id: "sub-2", license_arn: "arn:l-2" }),
      usage("u5", "2027-01-10T10:40:00Z", { dimension: "other_unit" }),
    ]);
    const { send, sent } = sender("Success");
    expect(await reportDueUsage(send, NOW)).toBe(4);
    const first = sent[0].find((b) => b.ids.includes("u1"))!;
    expect(first).toMatchObject({
      licenseArn: "arn:l-1",
      accountId: "110106167239",
      dimension: "extra_run",
      quantity: 3,
      ids: ["u1", "u2"],
    });
    expect(first.timestamp.toISOString()).toBe("2027-01-10T10:05:00.000Z");
    expect(sent[0]).toHaveLength(4);
    expect(settles().every((s) => s.outcome === "reported")).toBe(true);
  });

  it("settles a retry that AWS answers with DuplicateRecord, once", async () => {
    pending([usage("u1", "2027-01-10T10:05:00Z")]);
    const { send } = sender("DuplicateRecord");
    expect(await reportDueUsage(send, NOW)).toBe(1);
    expect(settles()).toEqual([{ ids: ["u1"], outcome: "reported" }]);
  });

  it("settles nothing when the sender could not reach AWS", async () => {
    pending([usage("u1", "2027-01-10T10:05:00Z")]);
    const { send } = sender("retry");
    expect(await reportDueUsage(send, NOW)).toBe(0);
    expect(settles()).toEqual([]);
  });

  it("settles nothing when the sender throws", async () => {
    pending([usage("u1", "2027-01-10T10:05:00Z")]);
    await expect(reportDueUsage(vi.fn().mockRejectedValue(new Error("boom")), NOW)).rejects.toThrow("boom");
    expect(settles()).toEqual([]);
  });

  it("ends the subscription when AWS says the customer is not subscribed", async () => {
    pending([usage("u1", "2027-01-10T10:05:00Z")]);
    const { send } = sender("CustomerNotSubscribed");
    expect(await reportDueUsage(send, NOW)).toBe(1);
    const ended = db.query.mock.calls.find(([sql]) => String(sql).includes("UPDATE aws_subscriptions"));
    expect(ended?.[1]).toEqual(["sub-1"]);
    expect(settles()).toEqual([{ ids: ["u1"], outcome: "not-subscribed" }]);
  });

  it("marks usage older than 24 hours as expired and does not send it", async () => {
    pending([usage("old", "2027-01-09T11:00:00Z")]);
    const { send } = sender("Success");
    expect(await reportDueUsage(send, NOW)).toBe(0);
    expect(send).not.toHaveBeenCalled();
    expect(settles()).toEqual([{ ids: ["old"], outcome: "expired" }]);
  });

  it("sends an ended subscription's unfinished hour at once", async () => {
    pending([usage("u1", "2027-01-10T12:10:00Z", { status: "ended" })]);
    const { send } = sender("Success");
    expect(await reportDueUsage(send, NOW)).toBe(1);
  });

  it("sends 25 records at a time", async () => {
    pending(
      Array.from({ length: 30 }, (_, i) =>
        usage(`u${i}`, "2027-01-10T10:05:00Z", { subscription_id: `sub-${i}`, license_arn: `arn:l-${i}` }),
      ),
    );
    const { send, sent } = sender("Success");
    expect(await reportDueUsage(send, NOW)).toBe(30);
    expect(sent.map((c) => c.length)).toEqual([25, 5]);
  });
});
