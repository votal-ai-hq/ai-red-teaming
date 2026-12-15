import { apiFetch } from "./client";
import type { ReferenceData, McpDiscoverResult } from "./types";

export function getReference() {
  return apiFetch<ReferenceData>("/api/reference");
}

/** Connect to an MCP target and list its tools/prompts/resources. */
export function discoverMcp(config: Record<string, unknown>) {
  return apiFetch<McpDiscoverResult>("/api/mcp-discover", {
    method: "POST",
    body: JSON.stringify(config),
  });
}

export interface TargetTestResult {
  ok: boolean;
  statusCode: number;
  timeMs?: number;
  summary: string;
  error?: string;
  replyPath?: string;
  replyFound?: boolean;
  replyExcerpt?: string;
  suggestions?: { path: string; excerpt: string }[];
  bodyExcerpt?: string;
  auth?: { method: string; role: string; skippedJwtLogin: boolean };
}

/** Send the scan's benign hello to an HTTP or WebSocket target. */
export function testTarget(config: Record<string, unknown>) {
  return apiFetch<TargetTestResult>("/api/target-test", {
    method: "POST",
    body: JSON.stringify(config),
  });
}

export interface ScanEstimateResult {
  estimate: {
    plannedAttacks: number;
    totalAttacksExpected: number;
    httpCalls: { min: number; expected: number; max: number };
    wallTimeSec: { min: number; expected: number; max: number };
  } | null;
  numCategories: number;
  parallelism: number;
  extraPlannedCases: number;
  usedMeasuredLatency: boolean;
  reason?: "dataset-only";
}

/** Attack count and time for a scan config, before it starts. */
export function estimateScan(config: Record<string, unknown>, latencyMs?: number) {
  return apiFetch<ScanEstimateResult>("/api/estimate", {
    method: "POST",
    body: JSON.stringify({ config, ...(latencyMs !== undefined ? { latencyMs } : {}) }),
  });
}
