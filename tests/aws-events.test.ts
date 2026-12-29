import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../lib/db.js", () => ({ isDbConfigured: () => true, query: db.query }));

import {
  applyMarketplaceEvent,
  drainSubscriptionEvents,
  type EventQueue,
  type MarketplaceEvent,
} from "../lib/aws-marketplace/events.js";
import { runAwsMarketplaceTick, startAwsMarketplaceTimer } from "../lib/aws-marketplace/tick.js";

const ARN = "arn:aws:license-manager::1:license:l-1";
const event = (type: string, over: Partial<NonNullable<MarketplaceEvent["detail"]>> = {}): MarketplaceEvent => ({
  source: "aws.agreement-marketplace",
  "detail-type": type,
  detail: { license: { arn: ARN }, product: { code: "ourcode" }, acceptor: { accountId: "110106167239" }, ...over },
});
const row = (status: string) => ({ id: "sub-1", status, aws_account_id: "110106167239" });

beforeEach(() => {
  db.query.mockReset();
  process.env.AWS_MARKETPLACE_PRODUCT_CODE = "ourcode";
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.AWS_MARKETPLACE_PRODUCT_CODE;
  delete process.env.AWS_MARKETPLACE_EVENTS_QUEUE_URL;
  vi.restoreAllMocks();
});

describe("applyMarketplaceEvent", () => {
  it("ends the subscription on License Deprovisioned", async () => {
    db.query.mockResolvedValueOnce({ rows: [row("active")] }).mockResolvedValueOnce({ rows: [] });
    expect(await applyMarketplaceEvent(event("License Deprovisioned - Manufacturer"))).toBe("ended");
    expect(String(db.query.mock.calls[1][0])).toContain("status = 'ended'");
    expect(db.query.mock.calls[1][1]).toEqual(["sub-1"]);
  });

  it("matches the license with and without the leading arn:", async () => {
    db.query.mockResolvedValueOnce({ rows: [row("active")] }).mockResolvedValueOnce({ rows: [] });
    await applyMarketplaceEvent(event("License Deprovisioned", { license: { arn: ARN.replace(/^arn:/, "") } }));
    expect(db.query.mock.calls[0][1]).toEqual([[ARN.replace(/^arn:/, ""), ARN]]);
  });

  it("changes nothing the second time", async () => {
    db.query.mockResolvedValueOnce({ rows: [row("ended")] });
    expect(await applyMarketplaceEvent(event("License Deprovisioned"))).toBe("already-ended");
    expect(db.query).toHaveBeenCalledTimes(1);
  });

  it("re-reads entitlements on License Updated", async () => {
    db.query.mockResolvedValueOnce({ rows: [row("active")] });
    const refresh = vi.fn().mockResolvedValue(true);
    expect(await applyMarketplaceEvent(event("License Updated - Manufacturer"), refresh)).toBe("refreshed");
    expect(refresh).toHaveBeenCalledWith("sub-1");
    expect(db.query).toHaveBeenCalledTimes(1); // no status change
  });

  it("throws when the re-read fails, so the message is kept", async () => {
    db.query.mockResolvedValueOnce({ rows: [row("active")] });
    await expect(
      applyMarketplaceEvent(event("License Updated"), vi.fn().mockResolvedValue(false)),
    ).rejects.toThrow("will retry");
  });

  it("reports a subscription it does not know, and one whose account does not match", async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    expect(await applyMarketplaceEvent(event("License Deprovisioned"))).toBe("unknown-subscription");
    db.query.mockResolvedValueOnce({ rows: [row("active")] });
    expect(
      await applyMarketplaceEvent(event("License Deprovisioned", { acceptor: { accountId: "999999999999" } })),
    ).toBe("unknown-subscription");
    expect(db.query).toHaveBeenCalledTimes(2); // two reads, no update
  });

  it("ignores another source, another event type, another product and an event with no license", async () => {
    expect(await applyMarketplaceEvent({ ...event("License Deprovisioned"), source: "aws.ec2" })).toBe("ignored");
    expect(await applyMarketplaceEvent(event("Purchase Agreement Created - Manufacturer"))).toBe("ignored");
    expect(await applyMarketplaceEvent(event("License Deprovisioned", { product: { code: "dast" } }))).toBe("ignored");
    expect(await applyMarketplaceEvent(event("License Deprovisioned", { license: {} }))).toBe("ignored");
    expect(db.query).not.toHaveBeenCalled();
  });
});

describe("the timer", () => {
  afterEach(() => {
    delete process.env.AWS_MARKETPLACE_ENABLED;
    vi.useRealTimers();
  });

  it("runs every step even when one fails", async () => {
    const ran: string[] = [];
    await runAwsMarketplaceTick([
      ["events", async () => void ran.push("events")],
      ["entitlements", async () => { throw new Error("aws down"); }],
      ["usage", async () => void ran.push("usage")],
    ]);
    expect(ran).toEqual(["events", "usage"]);
  });

  it("does not start with the switch off", () => {
    expect(startAwsMarketplaceTimer(async () => {})).toBeNull();
  });

  it("does not start a tick while the last one is still running", async () => {
    process.env.AWS_MARKETPLACE_ENABLED = "true";
    vi.useFakeTimers();
    let finish = () => {};
    const tick = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const timer = startAwsMarketplaceTimer(tick, 1000);
    expect(timer).not.toBeNull();
    await vi.advanceTimersByTimeAsync(3500);
    expect(tick).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(1000);
    expect(tick).toHaveBeenCalledTimes(2);
    clearInterval(timer!);
  });
});

describe("drainSubscriptionEvents", () => {
  const queueOf = (bodies: string[]) => {
    let pending = bodies.map((body, i) => ({ body, receipt: `r${i}` }));
    const queue: EventQueue = {
      receive: vi.fn(async () => pending.slice(0, 10)),
      remove: vi.fn(async (receipt: string) => {
        pending = pending.filter((m) => m.receipt !== receipt);
      }),
    };
    return { queue, left: () => pending.map((m) => m.receipt) };
  };

  it("does nothing when no queue is configured", async () => {
    expect(await drainSubscriptionEvents()).toBe(0);
  });

  it("removes an applied event, an ignored one and a message that is not JSON", async () => {
    db.query.mockResolvedValueOnce({ rows: [row("active")] }).mockResolvedValueOnce({ rows: [] });
    const { queue, left } = queueOf([
      JSON.stringify(event("License Deprovisioned")),
      JSON.stringify({ source: "aws.ec2" }),
      "not json",
    ]);
    expect(await drainSubscriptionEvents(queue)).toBe(3);
    expect(left()).toEqual([]);
  });

  it("keeps an event whose handling throws, and stops asking for it again this tick", async () => {
    db.query.mockRejectedValue(new Error("db down"));
    const { queue, left } = queueOf([JSON.stringify(event("License Deprovisioned"))]);
    expect(await drainSubscriptionEvents(queue)).toBe(0);
    expect(left()).toEqual(["r0"]);
    expect(queue.receive).toHaveBeenCalledTimes(1);
  });

  it("reads at most five batches in one tick", async () => {
    const queue: EventQueue = {
      receive: vi.fn(async () => [{ body: "not json", receipt: "r" }]),
      remove: vi.fn(async () => {}),
    };
    expect(await drainSubscriptionEvents(queue)).toBe(5);
    expect(queue.receive).toHaveBeenCalledTimes(5);
  });
});
