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
