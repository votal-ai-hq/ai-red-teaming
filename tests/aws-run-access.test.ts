import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = vi.hoisted(() => ({ configured: true, queryWithRetry: vi.fn() }));
vi.mock("../lib/db.js", () => ({
  isDbConfigured: () => db.configured,
  queryWithRetry: db.queryWithRetry,
}));

import {
  decideRunAccess,
  getRunAccess,
  isAwsMarketplaceEnabled,
  RUN_ACCESS_DENIED_CODE,
} from "../lib/aws-marketplace/run-access.js";

describe("decideRunAccess", () => {
  it("allows an organization with no subscription as a direct customer", () => {
    expect(decideRunAccess([])).toEqual({ allowed: true, awsCustomer: false });
  });

  it("allows an AWS customer with an active subscription", () => {
    expect(decideRunAccess([{ status: "active" }])).toEqual({ allowed: true, awsCustomer: true });
  });

  it("allows when one subscription ended and another is active", () => {
    expect(decideRunAccess([{ status: "ended" }, { status: "active" }])).toEqual({
      allowed: true,
      awsCustomer: true,
    });
  });

  it("refuses when every subscription has ended", () => {
    const r = decideRunAccess([{ status: "ended" }, { status: "ended" }]);
    expect(r.allowed).toBe(false);
    if (!r.allowed) expect(r.code).toBe(RUN_ACCESS_DENIED_CODE);
  });
});

describe("getRunAccess", () => {
  beforeEach(() => {
    db.configured = true;
    db.queryWithRetry.mockReset();
    process.env.AWS_MARKETPLACE_ENABLED = "true";
  });
  afterEach(() => {
    delete process.env.AWS_MARKETPLACE_ENABLED;
  });

  it("does not read the table when the switch is off", async () => {
    delete process.env.AWS_MARKETPLACE_ENABLED;
    expect(isAwsMarketplaceEnabled()).toBe(false);
    expect(await getRunAccess("t1")).toEqual({ allowed: true, awsCustomer: false });
    expect(db.queryWithRetry).not.toHaveBeenCalled();
  });

  it("is on only for the exact value true", () => {
    process.env.AWS_MARKETPLACE_ENABLED = "1";
    expect(isAwsMarketplaceEnabled()).toBe(false);
  });

  it("does not read the table without a database or an organization", async () => {
    expect(await getRunAccess(undefined)).toEqual({ allowed: true, awsCustomer: false });
    db.configured = false;
    expect(await getRunAccess("t1")).toEqual({ allowed: true, awsCustomer: false });
    expect(db.queryWithRetry).not.toHaveBeenCalled();
  });

  it("reads only the organization's own rows", async () => {
    db.queryWithRetry.mockResolvedValue({ rows: [{ status: "ended" }] });
    const r = await getRunAccess("t1");
    expect(r.allowed).toBe(false);
    expect(db.queryWithRetry).toHaveBeenCalledWith(expect.stringContaining("tenant_id = $1"), ["t1"]);
  });

  it("throws on a database error instead of allowing the run", async () => {
    db.queryWithRetry.mockRejectedValue(new Error("db down"));
    await expect(getRunAccess("t1")).rejects.toThrow("db down");
  });
});
