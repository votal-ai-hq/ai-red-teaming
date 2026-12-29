/**
 * The cookie that carries a buyer's pending AWS subscription from the AWS
 * sign-up route to the link step, across sign-up or sign-in
 * (docs/specs/aws-marketplace, parts 3 and 4). Signed with HMAC so the browser
 * can't swap in another subscription's id.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { getCookieSecure, getSessionSecret, parseCookies } from "../auth-simple.js";

export const PENDING_AWS_SUBSCRIPTION_COOKIE = "rt_aws_pending";
// Long enough to confirm an email the next day or sign up after the weekend. Past
// that the buyer reopens the product in AWS Marketplace, which sends them through
// the sign-up route again.
export const PENDING_AWS_SUBSCRIPTION_MAX_AGE_S = 7 * 24 * 60 * 60;

function sign(body: string): string {
  // Same secret as the session cookie. The prefix keeps the two uses apart.
  return createHmac("sha256", getSessionSecret()).update(`aws-pending:${body}`).digest("base64url");
}

export function signPendingSubscription(subscriptionId: string, now = Date.now()): string {
  const body = Buffer.from(
    JSON.stringify({ sid: subscriptionId, exp: now + PENDING_AWS_SUBSCRIPTION_MAX_AGE_S * 1000 }),
  ).toString("base64url");
  return `${body}.${sign(body)}`;
}

/** The subscription id, or null when the value is missing, tampered with or expired. */
export function verifyPendingSubscription(
  value: string | undefined | null,
  now = Date.now(),
): string | null {
  const [body, sig] = (value ?? "").split(".");
  if (!body || !sig) return null;
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(body));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  try {
    const json = JSON.parse(Buffer.from(body, "base64url").toString("utf8"));
    if (typeof json?.sid !== "string" || typeof json?.exp !== "number") return null;
    return now > json.exp ? null : json.sid;
  } catch {
    return null;
  }
}

/** The pending subscription id carried by a request's Cookie header, or null. */
export function readPendingSubscription(cookieHeader: string | undefined): string | null {
  return verifyPendingSubscription(parseCookies(cookieHeader)[PENDING_AWS_SUBSCRIPTION_COOKIE]);
}

export function buildPendingSubscriptionCookie(subscriptionId: string): string {
  const secure = getCookieSecure() ? "; Secure" : "";
  return `${PENDING_AWS_SUBSCRIPTION_COOKIE}=${signPendingSubscription(subscriptionId)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${PENDING_AWS_SUBSCRIPTION_MAX_AGE_S}${secure}`;
}

export function buildClearPendingSubscriptionCookie(): string {
  const secure = getCookieSecure() ? "; Secure" : "";
  return `${PENDING_AWS_SUBSCRIPTION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${secure}`;
}
