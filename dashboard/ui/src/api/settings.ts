import { apiFetch } from "./client";

/** An organization's saved key for a provider. The key itself never comes back. */
export interface LlmKeySummary {
  provider: string;
  keyHint: string;
  baseUrl: string;
  apiVersion: string;
  updatedBy: string;
  updatedAt: string;
}

export interface LlmProviderStatus {
  id: string;
  label: string;
  baseUrl: "none" | "optional" | "required";
  baseUrlLabel?: string;
  defaultBaseUrl?: string;
  keyOptionalWithBaseUrl?: boolean;
  keyUrl?: string;
  exampleModels?: string[];
  apiVersionDefault?: string;
  organizationKey: LlmKeySummary | null;
  /** The platform has a key for this provider that this organization may use. */
  serverKey: boolean;
}

export interface LlmKeysResponse {
  providers: LlmProviderStatus[];
  /** Whether providers without the organization's key may use the platform's. */
  serverKeysAllowed: boolean;
  encryptedAtRest: boolean;
}

export interface LlmKeyInput {
  apiKey?: string;
  baseUrl?: string;
  apiVersion?: string;
}

export interface LlmKeyTestResult {
  ok: boolean;
  status?: number;
  message: string;
  models?: number;
}

export function listLlmKeys() {
  return apiFetch<LlmKeysResponse>("/api/settings/llm-keys");
}

export function saveLlmKey(provider: string, input: LlmKeyInput) {
  return apiFetch<{ key: LlmKeySummary }>(`/api/settings/llm-keys/${encodeURIComponent(provider)}`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

export function deleteLlmKey(provider: string) {
  return apiFetch<{ ok: boolean }>(`/api/settings/llm-keys/${encodeURIComponent(provider)}`, { method: "DELETE" });
}

/** Test the saved key, or unsaved values merged onto it. Makes no paid call. */
export function testLlmKey(provider: string, input: LlmKeyInput = {}) {
  return apiFetch<LlmKeyTestResult>(`/api/settings/llm-keys/${encodeURIComponent(provider)}/test`, {
    method: "POST",
    body: JSON.stringify(input),
  });
}

/** Which key a provider will use for this organization, for hints next to provider pickers. */
export type KeySource = { kind: "organization"; hint: string } | { kind: "platform" } | { kind: "missing" };

export function keySourceFor(status: LlmProviderStatus | undefined): KeySource {
  if (!status) return { kind: "missing" };
  if (status.organizationKey) return { kind: "organization", hint: status.organizationKey.keyHint };
  if (status.serverKey) return { kind: "platform" };
  return { kind: "missing" };
}

/** The organization's AWS Marketplace subscription; null for a direct customer. */
export interface AwsSubscription {
  status: "active" | "ended";
  entitlements: Record<string, number>;
  termEndsAt: string | null;
  listingUrl: string | null;
}

export function getAwsSubscription(): Promise<AwsSubscription | null> {
  return apiFetch<{ subscription: AwsSubscription | null }>("/api/aws-marketplace/status").then((r) => r.subscription);
}
