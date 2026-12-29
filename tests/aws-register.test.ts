import { createHmac } from "node:crypto";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

const db = vi.hoisted(() => ({ query: vi.fn() }));
vi.mock("../lib/db.js", () => ({ isDbConfigured: () => true, query: db.query }));

import {
  PENDING_AWS_SUBSCRIPTION_COOKIE,
  PENDING_AWS_SUBSCRIPTION_MAX_AGE_S,
  buildPendingSubscriptionCookie,
  readPendingSubscription,
  signPendingSubscription,
  verifyPendingSubscription,
} from "../lib/aws-marketplace/pending-cookie.js";
import {
  REGISTER_REJECTED_MESSAGE,
  REGISTER_WRONG_PRODUCT_MESSAGE,
  registerPendingSubscription,
} from "../lib/aws-marketplace/register.js";

const SECRET = "test-secret-test-secret-test-secret-1234";

describe("pending subscription cookie", () => {
  beforeEach(() => {
    process.env.SIMPLE_AUTH_SESSION_SECRET = SECRET;
  });
  afterEach(() => {
    delete process.env.SIMPLE_AUTH_SESSION_SECRET;
    delete process.env.SIMPLE_AUTH_COOKIE_SECURE;
  });

  it("verifies a value it signed", () => {
    expect(verifyPendingSubscription(signPendingSubscription("sub-1"))).toBe("sub-1");
  });

  it("refuses a changed id", () => {
    const [, sig] = signPendingSubscription("sub-1").split(".");
    const forged = Buffer.from(JSON.stringify({ sid: "sub-2", exp: Date.now() + 60_000 })).toString(
      "base64url",
    );
    expect(verifyPendingSubscription(`${forged}.${sig}`)).toBeNull();
  });

  it("refuses a changed signature, a missing value and junk", () => {
    const [body] = signPendingSubscription("sub-1").split(".");
    expect(verifyPendingSubscription(`${body}.AAAA`)).toBeNull();
    expect(verifyPendingSubscription(undefined)).toBeNull();
    expect(verifyPendingSubscription("")).toBeNull();
    expect(verifyPendingSubscription("not-a-cookie")).toBeNull();
  });

  it("refuses an expired value", () => {
    const value = signPendingSubscription("sub-1", 0);
    expect(verifyPendingSubscription(value, PENDING_AWS_SUBSCRIPTION_MAX_AGE_S * 1000 + 1)).toBeNull();
    expect(verifyPendingSubscription(value, PENDING_AWS_SUBSCRIPTION_MAX_AGE_S * 1000 - 1)).toBe("sub-1");
  });

  it("refuses a value signed with another secret", () => {
    const value = signPendingSubscription("sub-1");
    process.env.SIMPLE_AUTH_SESSION_SECRET = SECRET.replace("1234", "9999");
    expect(verifyPendingSubscription(value)).toBeNull();
  });

  it("refuses a value signed without the prefix that keeps the two uses apart", () => {
    const body = Buffer.from(JSON.stringify({ sid: "sub-1", exp: Date.now() + 60_000 })).toString(
      "base64url",
    );
    const bare = createHmac("sha256", SECRET).update(body).digest("base64url");
    expect(verifyPendingSubscription(`${body}.${bare}`)).toBeNull();
  });

  it("builds a cookie the request reader accepts, Secure unless switched off", () => {
    const cookie = buildPendingSubscriptionCookie("sub-1");
    expect(cookie).toContain("HttpOnly");
    expect(cookie).toContain("SameSite=Lax");
    expect(cookie).toContain("; Secure");
    const pair = cookie.split(";")[0];
    expect(pair.startsWith(`${PENDING_AWS_SUBSCRIPTION_COOKIE}=`)).toBe(true);
    expect(readPendingSubscription(`other=1; ${pair}`)).toBe("sub-1");
    expect(readPendingSubscription(undefined)).toBeNull();

    process.env.SIMPLE_AUTH_COOKIE_SECURE = "false";
    expect(buildPendingSubscriptionCookie("sub-1")).not.toContain("Secure");
  });
});

describe("registerPendingSubscription", () => {
  const customer = {
    awsAccountId: "110106167239",
    licenseArn: "arn:aws:license-manager::1:license:l-1",
    productCode: "ourcode",
  };

  beforeEach(() => {
    db.query.mockReset();
    process.env.AWS_MARKETPLACE_PRODUCT_CODE = "ourcode";
    vi.spyOn(console, "error").mockImplementation(() => {});
  });
  afterEach(() => {
    delete process.env.AWS_MARKETPLACE_PRODUCT_CODE;
    vi.restoreAllMocks();
  });

  it("makes one pending row for a good token", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "sub-1", status: "pending", tenant_id: null }] });
    const r = await registerPendingSubscription("tok", async () => customer);
    expect(r).toEqual({
      ok: true,
      subscriptionId: "sub-1",
      licenseArn: customer.licenseArn,
      status: "pending",
      linked: false,
    });
    const [insertSql, insertParams] = db.query.mock.calls[0];
    expect(insertSql).toContain("ON CONFLICT (license_arn) DO NOTHING");
    expect(insertParams).toEqual([customer.awsAccountId, customer.licenseArn, customer.productCode]);
  });

  it("keeps an existing row and its status on a second visit", async () => {
    db.query
      .mockResolvedValueOnce({ rows: [] })
      .mockResolvedValueOnce({ rows: [{ id: "sub-1", status: "active", tenant_id: "t1" }] });
    const r = await registerPendingSubscription("tok", async () => customer);
    expect(r).toMatchObject({ ok: true, status: "active", linked: true });
    // Nothing but the insert-if-missing and the read: no update that could reset it.
    expect(db.query).toHaveBeenCalledTimes(2);
    expect(String(db.query.mock.calls[1][0])).toMatch(/^SELECT/);
  });

  it("refuses a token for another product and writes nothing", async () => {
    const r = await registerPendingSubscription("tok", async () => ({
      ...customer,
      productCode: "someoneelse",
    }));
    expect(r).toEqual({ ok: false, reason: REGISTER_WRONG_PRODUCT_MESSAGE });
    expect(db.query).not.toHaveBeenCalled();
  });

  it("gives the fixed message when AWS rejects the token, and logs only the error name", async () => {
    const err = new Error("token SECRET-TOKEN-VALUE is invalid");
    err.name = "InvalidTokenException";
    const r = await registerPendingSubscription("SECRET-TOKEN-VALUE", async () => {
      throw err;
    });
    expect(r).toEqual({ ok: false, reason: REGISTER_REJECTED_MESSAGE });
    expect(db.query).not.toHaveBeenCalled();
    const logged = vi.mocked(console.error).mock.calls.flat().join(" ");
    expect(logged).toContain("InvalidTokenException");
    expect(logged).not.toContain("SECRET-TOKEN-VALUE");
  });

  it("throws when the product code setting is missing", async () => {
    delete process.env.AWS_MARKETPLACE_PRODUCT_CODE;
    await expect(registerPendingSubscription("tok", async () => customer)).rejects.toThrow(
      "AWS_MARKETPLACE_PRODUCT_CODE",
    );
  });

  it("throws on a database error", async () => {
    db.query.mockRejectedValue(new Error("db down"));
    await expect(registerPendingSubscription("tok", async () => customer)).rejects.toThrow("db down");
  });
});
