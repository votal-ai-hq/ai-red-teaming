import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../lib/db.js", () => ({ isDbConfigured: () => true, query: db.query }));

import {
  readEntitlements,
  refreshDueEntitlements,
  refreshEntitlement,
} from "../lib/aws-marketplace/entitlements.js";

beforeEach(() => {
  db.query.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  delete process.env.AWS_MARKETPLACE_PRODUCT_CODE;
  vi.restoreAllMocks();
});

describe("readEntitlements", () => {
  it("sums each unit and keeps the latest end date", () => {
    expect(
      readEntitlements([
        { Dimension: "targets", Value: { IntegerValue: 2 }, ExpirationDate: new Date("2027-06-01T00:00:00Z") },
        { Dimension: "targets", Value: { IntegerValue: 1 }, ExpirationDate: new Date("2027-12-01T00:00:00Z") },
        { Dimension: "runs", Value: { IntegerValue: 5 } },
      ]),
    ).toEqual({ quantities: { targets: 3, runs: 5 }, termEndsAt: "2027-12-01T00:00:00.000Z" });
  });

  it("is empty for an empty list and skips entries with no unit", () => {
    expect(readEntitlements([])).toEqual({ quantities: {}, termEndsAt: null });
    expect(readEntitlements([{ Value: { IntegerValue: 9 } }])).toEqual({ quantities: {}, termEndsAt: null });
  });
});

describe("refreshEntitlement", () => {
  const sub = { license_arn: "arn:l-1", product_code: "ourcode" };

  it("stores what AWS answers", async () => {
    db.query.mockResolvedValueOnce({ rows: [sub] }).mockResolvedValueOnce({ rows: [] });
    const fetcher = vi.fn().mockResolvedValue({ quantities: { targets: 3 }, termEndsAt: "2027-12-01T00:00:00.000Z" });
    expect(await refreshEntitlement("sub-1", fetcher)).toBe(true);
    expect(fetcher).toHaveBeenCalledWith({ licenseArn: "arn:l-1", productCode: "ourcode" });
    const [sql, params] = db.query.mock.calls[1];
    expect(sql).toContain("UPDATE aws_subscriptions");
    expect(params).toEqual(["sub-1", JSON.stringify({ targets: 3 }), "2027-12-01T00:00:00.000Z"]);
  });

  it("keeps the stored values and returns false when AWS can't be reached", async () => {
    db.query.mockResolvedValueOnce({ rows: [sub] });
    const fetcher = vi.fn().mockRejectedValue(new Error("aws down"));
    expect(await refreshEntitlement("sub-1", fetcher)).toBe(false);
    expect(db.query).toHaveBeenCalledTimes(1); // the read only, no update
  });

  it("falls back to the configured product code for an old row without one", async () => {
    process.env.AWS_MARKETPLACE_PRODUCT_CODE = "fromsettings";
    db.query
      .mockResolvedValueOnce({ rows: [{ license_arn: "arn:l-1", product_code: null }] })
      .mockResolvedValueOnce({ rows: [] });
    const fetcher = vi.fn().mockResolvedValue({ quantities: {}, termEndsAt: null });
    await refreshEntitlement("sub-1", fetcher);
    expect(fetcher).toHaveBeenCalledWith({ licenseArn: "arn:l-1", productCode: "fromsettings" });
  });

  it("returns false for a subscription that does not exist", async () => {
    db.query.mockResolvedValueOnce({ rows: [] });
    const fetcher = vi.fn();
    expect(await refreshEntitlement("nope", fetcher)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it("throws on a database error", async () => {
    db.query.mockRejectedValue(new Error("db down"));
    await expect(refreshEntitlement("sub-1", vi.fn())).rejects.toThrow("db down");
  });
});

describe("refreshDueEntitlements", () => {
  it("asks only for active subscriptions not read in the last day, and counts the ones stored", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [{ id: "a" }, { id: "b" }] }) // the due list
      .mockResolvedValueOnce({ rows: [{ license_arn: "arn:a", product_code: "c" }] })
      .mockResolvedValueOnce({ rows: [] }) // a stored
      .mockResolvedValueOnce({ rows: [{ license_arn: "arn:b", product_code: "c" }] });
    const fetcher = vi
      .fn()
      .mockResolvedValueOnce({ quantities: { targets: 1 }, termEndsAt: null })
      .mockRejectedValueOnce(new Error("aws down"));
    expect(await refreshDueEntitlements(fetcher)).toBe(1);
    const dueSql = String(db.query.mock.calls[0][0]);
    expect(dueSql).toContain("status = 'active'");
    expect(dueSql).toContain("interval '1 day'");
    expect(dueSql).toContain("LIMIT 20");
  });
});
