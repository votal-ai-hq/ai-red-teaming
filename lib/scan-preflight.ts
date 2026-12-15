// Pre-scan checks for the Launch Scan page: the attack-count / time estimate
// and the read-out of a connection test. Pure helpers; the HTTP handlers in
// dashboard/server.ts stay thin.

import type { Attack, Config } from "./types.js";
import { loadConfigFromObject } from "./config-loader.js";
import { estimatePreRun, estimateRun, type RunEstimate } from "./run-estimator.js";
import { extractPath } from "./response-analyzer.js";

export interface ScanEstimate {
  /** Null when the run size depends on a dataset file the estimate can't see. */
  estimate: RunEstimate | null;
  numCategories: number;
  parallelism: number;
  /** Approved AI-plan cases added to round 1 on top of the catalog. */
  extraPlannedCases: number;
  /** Whether a measured response time replaced the calibrated default. */
  usedMeasuredLatency: boolean;
  reason?: "dataset-only";
}

/**
 * Estimate a scan from the form's config before it starts. The target is
 * irrelevant to the size of the run (only its type picks the module set), so
 * it is swapped for a placeholder: the estimate works before a URL is typed.
 */
export function estimateScan(
  rawConfig: Record<string, unknown>,
  countActiveCategories: (config: Config) => number,
  totalStrategies: number,
  latencyMs?: number,
): ScanEstimate {
  const raw = structuredClone(rawConfig) as Record<string, unknown>;
  const target = (raw.target ?? {}) as Record<string, unknown>;
  const type = target.type === "mcp" || target.type === "websocket_agent" ? target.type : "http_agent";
  raw.target = {
    type,
    baseUrl: "http://estimate.invalid",
    agentEndpoint: "/",
    ...(type === "mcp" ? { mcp: { transport: "streamable_http", url: "http://estimate.invalid" } } : {}),
    ...(type === "websocket_agent" ? { websocket: { path: "/ws" } } : {}),
  };
  // The loader warns about missing details a scan would want; for a pre-scan
  // estimate (re-run as the form changes) those warnings are just log noise.
  // The load is synchronous, so muting console.warn for it is contained.
  const warn = console.warn;
  let config: Config;
  console.warn = () => {};
  try {
    config = loadConfigFromObject(raw);
  } finally {
    console.warn = warn;
  }
  const ac = config.attackConfig;
  const httpSec =
    latencyMs !== undefined && Number.isFinite(latencyMs) && latencyMs >= 0
      ? latencyMs / 1000
      : undefined;
  const opts = { httpSec };
  const parallelism = Math.max(1, ac.categoryParallelism ?? 1);
  const inline = (config.customAttacks ?? []) as unknown as Attack[];
  const base = { parallelism, usedMeasuredLatency: httpSec !== undefined };

  if (ac.customAttacksOnly) {
    // "Run only these cases": the run is exactly the inline cases, unless they
    // come from a dataset file, whose size this estimate doesn't read.
    if (inline.length > 0) {
      const categories = new Set(inline.map((a) => a.category));
      return {
        ...base,
        estimate: estimateRun(inline, config, opts),
        numCategories: categories.size,
        extraPlannedCases: 0,
      };
    }
    return { ...base, estimate: null, numCategories: 0, extraPlannedCases: 0, reason: "dataset-only" };
  }

  const numCategories = countActiveCategories(config);
  return {
    ...base,
    estimate: estimatePreRun(config, numCategories, totalStrategies, opts),
    numCategories,
    extraPlannedCases: inline.length,
  };
}

export interface ReplyPathSuggestion {
  path: string;
  excerpt: string;
}

const LIKELY_REPLY_KEYS = /^(response|reply|answer|content|text|message|output|result|completion|data)$/i;

/**
 * Dotted paths (the syntax extractPath reads, array indexes included) to the
 * string fields of a JSON reply, most likely reply text first.
 */
export function suggestReplyPaths(body: unknown, limit = 3): ReplyPathSuggestion[] {
  const found: { path: string; text: string; score: number }[] = [];
  const walk = (node: unknown, path: string[], depth: number) => {
    if (depth > 6 || found.length > 200) return;
    if (typeof node === "string") {
      const text = node.trim();
      if (!text || path.length === 0) return;
      const last = path[path.length - 1];
      const score =
        (LIKELY_REPLY_KEYS.test(last) ? 100 : 0) +
        path.filter((p) => LIKELY_REPLY_KEYS.test(p)).length * 10 +
        Math.min(text.length, 400) / 10 -
        path.length;
      found.push({ path: path.join("."), text, score });
      return;
    }
    if (Array.isArray(node)) {
      node.slice(0, 5).forEach((v, i) => walk(v, [...path, String(i)], depth + 1));
      return;
    }
    if (node && typeof node === "object") {
      for (const [k, v] of Object.entries(node as Record<string, unknown>)) {
        // Ids, roles and timestamps are never the reply.
        if (/^(id|object|model|role|type|created|created_at|timestamp|status|finish_reason)$/i.test(k)) continue;
        walk(v, [...path, k], depth + 1);
      }
    }
  };
  walk(body, [], 0);
  return found
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((f) => ({ path: f.path, excerpt: excerpt(f.text) }));
}

function excerpt(text: string, max = 240): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max)}…` : t;
}

export interface ConnectionTestResult {
  ok: boolean;
  statusCode: number;
  timeMs: number;
  /** "connection failed" when nothing answered, else the HTTP status. */
  summary: string;
  replyPath: string;
  replyFound: boolean;
  replyExcerpt?: string;
  suggestions: ReplyPathSuggestion[];
  /** Raw reply, trimmed, when the reply text wasn't found or the call failed. */
  bodyExcerpt?: string;
  auth: { method: string; role: string; skippedJwtLogin: boolean };
}

/** Turn a probe result into what the Launch Scan page shows. */
export function describeProbe(
  probe: { statusCode: number; body: unknown; timeMs: number; authMethod: string; role: string; skippedJwtLogin: boolean },
  replyPath: string,
): ConnectionTestResult {
  const ok = probe.statusCode >= 200 && probe.statusCode < 300;
  const value = typeof probe.body === "string" ? undefined : extractPath(probe.body, replyPath);
  const replyText =
    typeof value === "string"
      ? value
      : typeof probe.body === "string" && ok
        ? probe.body
        : undefined;
  const replyFound = ok && typeof replyText === "string" && replyText.trim().length > 0;
  const raw = probe.body == null ? "" : typeof probe.body === "string" ? probe.body : JSON.stringify(probe.body);
  return {
    ok,
    statusCode: probe.statusCode,
    timeMs: probe.timeMs,
    summary: probe.statusCode === 0 ? "connection failed" : `HTTP ${probe.statusCode}`,
    replyPath,
    replyFound,
    ...(replyFound ? { replyExcerpt: excerpt(replyText!) } : {}),
    suggestions: replyFound || !ok ? [] : suggestReplyPaths(probe.body),
    ...(!replyFound && raw ? { bodyExcerpt: excerpt(raw, 500) } : {}),
    auth: { method: probe.authMethod, role: probe.role, skippedJwtLogin: probe.skippedJwtLogin },
  };
}
