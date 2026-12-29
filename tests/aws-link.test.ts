import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = vi.hoisted(() => ({ configured: true, query: vi.fn(), queryWithRetry: vi.fn() }));
vi.mock("../lib/db.js", () => ({
  isDbConfigured: () => db.configured,
  query: db.query,
  queryWithRetry: db.queryWithRetry,
}));

import {
  getAwsSubscriptionStatus,
  linkPendingSubscription,
  linkPendingSubscriptionForRequest,
} from "../lib/aws-marketplace/link.js";
import {
  PENDING_AWS_SUBSCRIPTION_COOKIE,
  signPendingSubscription,
} from "../lib/aws-marketplace/pending-cookie.js";

const cookieFor = (id: string) => `${PENDING_AWS_SUBSCRIPTION_COOKIE}=${signPendingSubscription(id)}`;

beforeEach(() => {
  db.configured = true;
  db.query.mockReset();
  db.queryWithRetry.mockReset();
  process.env.AWS_MARKETPLACE_ENABLED = "true";
  process.env.SIMPLE_AUTH_SESSION_SECRET = "test-secret-test-secret-test-secret-1234";
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.AWS_MARKETPLACE_ENABLED;
  delete process.env.SIMPLE_AUTH_SESSION_SECRET;
  delete process.env.AWS_MARKETPLACE_LISTING_URL;
  vi.restoreAllMocks();
});

describe("linkPendingSubscription", () => {
  it("links a pending subscription to the organization", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: "sub-1" }] });
    const refresh = vi.fn().mockResolvedValue(true);
    expect(await linkPendingSubscription("t1", "buyer@example.com", cookieFor("sub-1"), refresh)).toBe(
      "linked",
    );
    const [sql, params] = db.query.mock.calls[0];
    // The conditions are in the update itself, so two sign-ins at once can't both win.
    expect(sql).toContain("tenant_id IS NULL AND status = 'pending'");
    expect(params).toEqual(["t1", "sub-1", "buyer@example.com"]);
    expect(db.query).toHaveBeenCalledTimes(1);
    // What was bought is read once, straight after the link.
    expect(refresh).toHaveBeenCalledWith("sub-1");
  });

  it("stays linked when the entitlement read fails", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: "sub-1" }] });
    const refresh = vi.fn().mockRejectedValue(new Error("aws down"));
    expect(await linkPendingSubscription("t1", null, cookieFor("sub-1"), refresh)).toBe("linked");
  });

  it("does not read entitlements when nothing was linked", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ tenant_id: "t1", status: "active" }] });
    const refresh = vi.fn();
    await linkPendingSubscription("t1", null, cookieFor("sub-1"), refresh);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("does nothing without a cookie, with a tampered one, or with the switch off", async () => {
    expect(await linkPendingSubscription("t1", null, undefined)).toBe("none");
    expect(await linkPendingSubscription("t1", null, `${cookieFor("sub-1")}x`)).toBe("none");
    delete process.env.AWS_MARKETPLACE_ENABLED;
    expect(await linkPendingSubscription("t1", null, cookieFor("sub-1"))).toBe("none");
    expect(db.query).not.toHaveBeenCalled();
  });

  it("takes the id only from the cookie", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: "sub-1" }] });
    await linkPendingSubscription("t1", null, `${cookieFor("sub-1")}; sid=sub-999`);
    expect(db.query.mock.calls[0][1][1]).toBe("sub-1");
  });

  it("is fine when this organization already holds it", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ tenant_id: "t1", status: "active" }] });
    expect(await linkPendingSubscription("t1", null, cookieFor("sub-1"))).toBe("already-linked");
  });

  it("refuses a subscription linked to another organization", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ tenant_id: "t2", status: "active" }] });
    expect(await linkPendingSubscription("t1", null, cookieFor("sub-1"))).toBe("other-organization");
  });

  it("refuses a subscription that ended before it was linked, or is gone", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ tenant_id: null, status: "ended" }] });
    expect(await linkPendingSubscription("t1", null, cookieFor("sub-1"))).toBe("ended");
    db.query.mockResolvedValueOnce({ rows: [] }).mockResolvedValueOnce({ rows: [] });
    expect(await linkPendingSubscription("t1", null, cookieFor("sub-1"))).toBe("gone");
  });
});

describe("linkPendingSubscriptionForRequest", () => {
  it("returns a cookie-clearing header once linked", async () => {
    db.query.mockResolvedValueOnce({ rows: [{ id: "sub-1" }] });
    const clear = await linkPendingSubscriptionForRequest("t1", null, cookieFor("sub-1"));
    expect(clear).toContain(`${PENDING_AWS_SUBSCRIPTION_COOKIE}=;`);
    expect(clear).toContain("Max-Age=0");
  });

  it("returns null when there is nothing to link", async () => {
    expect(await linkPendingSubscriptionForRequest("t1", null, "other=1")).toBeNull();
  });

  it("clears the cookie when the link can never succeed", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ tenant_id: "t2", status: "active" }] });
    expect(await linkPendingSubscriptionForRequest("t1", null, cookieFor("sub-1"))).toContain("Max-Age=0");
  });

  it("never throws and keeps the cookie on a database error, so it is tried again", async () => {
    db.query.mockRejectedValue(new Error("db down"));
    expect(await linkPendingSubscriptionForRequest("t1", null, cookieFor("sub-1"))).toBeNull();
  });
});

describe("getAwsSubscriptionStatus", () => {
  it("is null for a direct customer, with the switch off, and without an organization", async () => {
    db.queryWithRetry.mockResolvedValue({ rows: [] });
    expect(await getAwsSubscriptionStatus("t1")).toBeNull();
    expect(await getAwsSubscriptionStatus(undefined)).toBeNull();
    delete process.env.AWS_MARKETPLACE_ENABLED;
    expect(await getAwsSubscriptionStatus("t1")).toBeNull();
    expect(db.queryWithRetry).toHaveBeenCalledTimes(1);
  });

  it("reads only the organization's own rows", async () => {
    db.queryWithRetry.mockResolvedValue({ rows: [] });
    await getAwsSubscriptionStatus("t1");
    expect(db.queryWithRetry).toHaveBeenCalledWith(expect.stringContaining("tenant_id = $1"), ["t1"]);
  });

  it("is active with summed entitlements and the latest end date", async () => {
    process.env.AWS_MARKETPLACE_LISTING_URL = "https://example.test/listing";
    db.queryWithRetry.mockResolvedValue({
      rows: [
        { status: "active", entitlements: { targets: 2 }, term_ends_at: new Date("2027-06-01T00:00:00Z") },
        { status: "active", entitlements: { targets: 1, runs: 5 }, term_ends_at: new Date("2027-12-01T00:00:00Z") },
        { status: "ended", entitlements: { targets: 100 }, term_ends_at: new Date("2030-01-01T00:00:00Z") },
      ],
    });
    expect(await getAwsSubscriptionStatus("t1")).toEqual({
      status: "active",
      entitlements: { targets: 3, runs: 5 },
      termEndsAt: "2027-12-01T00:00:00.000Z",
      listingUrl: "https://example.test/listing",
    });
  });

  it("is ended when no subscription is active", async () => {
    db.queryWithRetry.mockResolvedValue({
      rows: [{ status: "ended", entitlements: { targets: 2 }, term_ends_at: null }],
    });
    expect(await getAwsSubscriptionStatus("t1")).toEqual({
      status: "ended",
      entitlements: {},
      termEndsAt: null,
      listingUrl: null,
    });
  });
});
