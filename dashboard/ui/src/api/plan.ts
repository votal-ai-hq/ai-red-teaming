import { apiFetch } from "./client";

export type Priority = "critical" | "high" | "medium" | "low";

export interface UseCaseInput {
  purpose: string;
  users?: string;
  data?: string;
  actions?: string;
  rules?: string;
}

export interface PlannedThreat {
  category: string;
  title: string;
  why: string;
  forms: string[];
  priority: Priority;
}

export interface PlannedCase {
  id: string;
  name: string;
  category: string;
  severity: Priority;
  prompt: string;
  successCriteria: string;
  description: string;
}

export interface UseCasePlan {
  understanding: string;
  assumptions: string[];
  missingInfo: string[];
  threats: PlannedThreat[];
  cases: PlannedCase[];
  dropped: { item: string; reason: string }[];
  applicationDetails: string;
  /** The model that made the plan (and its reasoning level, when one was sent). */
  plannedWith?: { provider: string; model: string; reasoning?: string };
}

/** Ask the planner agent to reason about a use case and propose threats + cases. */
export function planUseCase(
  config: Record<string, unknown>,
  useCase: UseCaseInput,
  opts: { casesPerThreat?: number; maxThreats?: number } = {},
) {
  return apiFetch<{ plan: UseCasePlan }>("/api/plan", {
    method: "POST",
    body: JSON.stringify({ config, useCase, ...opts }),
  });
}

export interface FindingsReview {
  basedOn: {
    reportFile: string;
    total: number;
    succeeded: number;
    partial: number;
    defended: number;
    errors: number;
    reviewed: number;
  };
  summary: string;
  weaknesses: { category: string; title: string; evidence: string[] }[];
  held: { category: string; title: string; observed: string }[];
}

export interface FollowUpPlan extends UseCasePlan {
  review: FindingsReview;
}

/** Ask the planner to read a finished scan's results and plan the next round. */
export function planFollowUp(
  config: Record<string, unknown>,
  reportFile: string,
  useCase?: UseCaseInput,
) {
  return apiFetch<{ plan: FollowUpPlan }>("/api/plan/followup", {
    method: "POST",
    body: JSON.stringify({ config, reportFile, ...(useCase?.purpose.trim() ? { useCase } : {}) }),
  });
}

// ── Industry templates and saved plans ──

export interface UseCaseTemplate {
  id: string;
  industry: string;
  name: string;
  useCase: UseCaseInput;
}

export function getPlanTemplates() {
  return apiFetch<{ templates: UseCaseTemplate[] }>("/api/plan-templates");
}

export interface SavedPlanCase {
  name: string;
  category: string;
  severity: Priority;
  prompt: string;
  successCriteria: string;
  description: string;
  include: boolean;
}

export interface SavedPlanData {
  name: string;
  industry: string;
  useCase: UseCaseInput;
  understanding: string;
  assumptions: string[];
  missingInfo: string[];
  threats: PlannedThreat[];
  cases: SavedPlanCase[];
  applicationDetails: string;
  only: boolean;
}

export interface SavedPlan extends SavedPlanData {
  id: string;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

export interface SavedPlanSummary {
  id: string;
  name: string;
  industry: string;
  caseCount: number;
  createdBy: string;
  updatedAt: string;
}

export function listSavedPlans() {
  return apiFetch<{ plans: SavedPlanSummary[] }>("/api/plans");
}

export function getSavedPlan(id: string) {
  return apiFetch<{ plan: SavedPlan }>(`/api/plans/${encodeURIComponent(id)}`);
}

/** Create a saved plan, or replace the one with `id`. */
export function savePlan(data: SavedPlanData, id?: string) {
  return apiFetch<{ plan: SavedPlan }>(id ? `/api/plans/${encodeURIComponent(id)}` : "/api/plans", {
    method: "POST",
    body: JSON.stringify(data),
  });
}

export function deleteSavedPlan(id: string) {
  return apiFetch<{ ok: boolean }>(`/api/plans/${encodeURIComponent(id)}`, { method: "DELETE" });
}

/** One finished run of a saved plan (newest first from the API). */
export interface PlanRun {
  reportFile: string;
  timestamp: string;
  targetUrl: string;
  score: number;
  totalAttacks: number;
  /** Attacks that succeeded (the target was vulnerable). */
  passed: number;
  partial: number;
  /** Attacks the target defended. */
  failed: number;
  errors: number;
  /** Set when the run's config is still available (to run the plan again). */
  runId: string | null;
}

export function listPlanRuns(id: string) {
  return apiFetch<{ runs: PlanRun[] }>(`/api/plans/${encodeURIComponent(id)}/runs`);
}
