/**
 * The AWS Marketplace timer (docs/specs/aws-marketplace, part 7): reads
 * subscription events, re-reads entitlements that are due, and reports usage.
 */

import { isDbConfigured } from "../db.js";
import { refreshDueEntitlements } from "./entitlements.js";
import { drainSubscriptionEvents } from "./events.js";
import { isAwsMarketplaceEnabled } from "./run-access.js";
import { reportDueUsage } from "./usage.js";

type Step = [name: string, run: () => Promise<unknown>];

const STEPS: Step[] = [
  ["events", () => drainSubscriptionEvents()],
  ["entitlements", () => refreshDueEntitlements()],
  ["usage", () => reportDueUsage()],
];

/** One pass. Each step is caught on its own, so one failing does not stop the others. */
export async function runAwsMarketplaceTick(steps: Step[] = STEPS): Promise<void> {
  for (const [name, run] of steps) {
    try {
      await run();
    } catch (e) {
      console.error(`[aws-marketplace] ${name} step failed: ${(e as Error)?.message ?? "error"}`);
    }
  }
}

const TICK_MS = 60_000;

/**
 * Starts the timer, only with the switch on and a database. A tick that is
 * still running is not started again. Returns the timer, or null when off.
 */
export function startAwsMarketplaceTimer(
  tick: () => Promise<void> = runAwsMarketplaceTick,
  everyMs = TICK_MS,
): NodeJS.Timeout | null {
  if (!isAwsMarketplaceEnabled() || !isDbConfigured()) return null;
  let running = false;
  const timer = setInterval(async () => {
    if (running) return;
    running = true;
    try {
      await tick();
    } finally {
      running = false;
    }
  }, everyMs);
  timer.unref();
  return timer;
}
