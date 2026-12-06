/**
 * Saved plans: a reviewed use case, its threat plan and test cases, kept so a
 * team can reload them, edit and run them again (regression) or adapt them.
 *
 * Storage follows the datasets pattern: Postgres (`saved_plans`, tenant-scoped)
 * when DATABASE_URL is set, otherwise one JSON file for the local instance.
 * Everything saved is validated and size-capped here, whatever the client sent.
 */

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isDbConfigured, query } from "./db.js";
import { MAX_INLINE_CUSTOM_ATTACKS } from "./custom-attacks-loader.js";
import { isAttackCategory, type SavedPlanTag } from "./types.js";
import { str, strList, toPriority, type Priority, type UseCaseInput } from "./use-case-planner.js";

export const SAVED_PLAN_LIMITS = {
  nameChars: 120,
  textChars: 4000,
  promptChars: 4000,
  threats: 50,
  cases: MAX_INLINE_CUSTOM_ATTACKS,
  /** Serialized size of one saved plan. */
  bytes: 1_000_000,
  /** Plans per tenant (file mode keeps all tenants' plans in one file). */
  perTenant: 200,
};

export interface SavedPlanThreat {
  category: string;
  title: string;
  why: string;
  forms: string[];
  priority: Priority;
}

export interface SavedPlanCase {
  name: string;
  category: string;
  severity: Priority;
  prompt: string;
  successCriteria: string;
  description: string;
  /** Whether the case was approved when the plan was saved. */
  include: boolean;
}

/** What the client sends and gets back (minus server-set fields). */
export interface SavedPlanData {
  name: string;
  industry: string;
  useCase: UseCaseInput;
  understanding: string;
  assumptions: string[];
  missingInfo: string[];
  threats: SavedPlanThreat[];
  cases: SavedPlanCase[];
  applicationDetails: string;
  /** true = run only these cases; false = add them to the standard catalog. */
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

function text(v: unknown, max: number): string {
  return str(v).slice(0, max);
}

/**
 * Validate a plan sent by a client. Throws with a user-facing message when it
 * can't be saved; drops individual invalid threats/cases.
 */
export function sanitizeSavedPlan(raw: unknown): SavedPlanData {
  if (!raw || typeof raw !== "object") throw new Error("Plan is missing");
  const o = raw as Record<string, unknown>;
  const name = text(o.name, SAVED_PLAN_LIMITS.nameChars);
  if (!name) throw new Error("Give the plan a name");

  const u = (o.useCase && typeof o.useCase === "object" ? o.useCase : {}) as Record<string, unknown>;
  const T = SAVED_PLAN_LIMITS.textChars;
  const useCase: UseCaseInput = {
    purpose: text(u.purpose, T),
    users: text(u.users, T),
    data: text(u.data, T),
    actions: text(u.actions, T),
    rules: text(u.rules, T),
  };

  const threats: SavedPlanThreat[] = (Array.isArray(o.threats) ? o.threats : [])
    .filter((t): t is Record<string, unknown> => !!t && typeof t === "object")
    .filter((t) => isAttackCategory(str(t.category)))
    .slice(0, SAVED_PLAN_LIMITS.threats)
    .map((t) => ({
      category: str(t.category),
      title: text(t.title, 200) || str(t.category),
      why: text(t.why, 1000),
      forms: strList(t.forms, 10).map((f) => f.slice(0, 300)),
      priority: toPriority(t.priority),
    }));

  const cases: SavedPlanCase[] = (Array.isArray(o.cases) ? o.cases : [])
    .filter((c): c is Record<string, unknown> => !!c && typeof c === "object")
    .filter((c) => isAttackCategory(str(c.category)) && str(c.prompt))
    .slice(0, SAVED_PLAN_LIMITS.cases)
    .map((c, i) => ({
      name: text(c.name, 200) || `Case ${i + 1}`,
      category: str(c.category),
      severity: toPriority(c.severity),
      prompt: text(c.prompt, SAVED_PLAN_LIMITS.promptChars),
      successCriteria: text(c.successCriteria, 1000),
      description: text(c.description, 1000),
      include: c.include !== false,
    }));
  if (cases.length === 0) throw new Error("The plan has no valid test cases to save");

  const plan: SavedPlanData = {
    name,
    industry: text(o.industry, 60),
    useCase,
    understanding: text(o.understanding, T),
    assumptions: strList(o.assumptions, 20).map((a) => a.slice(0, 500)),
    missingInfo: strList(o.missingInfo, 20).map((a) => a.slice(0, 500)),
    threats,
    cases,
    applicationDetails: text(o.applicationDetails, 8000),
    only: o.only !== false,
  };
  if (Buffer.byteLength(JSON.stringify(plan)) > SAVED_PLAN_LIMITS.bytes) {
    throw new Error("The plan is too large to save; remove some cases");
  }
  return plan;
}

function summarize(p: SavedPlan): SavedPlanSummary {
  return {
    id: p.id,
    name: p.name,
    industry: p.industry,
    caseCount: p.cases.length,
    createdBy: p.createdBy,
    updatedAt: p.updatedAt,
  };
}

const ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Saved plan ids are UUIDs; anything else is rejected before touching storage. */
export function isSavedPlanId(id: string): boolean {
  return ID_RE.test(id);
}

// ── File backend (no database: single local instance) ──

interface FileRecord extends SavedPlan {
  tenantId: string;
}

function filePath(): string {
  return process.env.SAVED_PLANS_PATH || join(import.meta.dirname, "..", "report", "saved-plans.json");
}

/** Drop the storage-only tenant field before returning a plan. */
function withoutTenant(r: FileRecord): SavedPlan {
  const plan: SavedPlan & { tenantId?: string } = { ...r };
  delete plan.tenantId;
  return plan;
}

function readFileRecords(): FileRecord[] {
  const p = filePath();
  if (!existsSync(p)) return [];
  try {
    const parsed = JSON.parse(readFileSync(p, "utf-8"));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeFileRecords(records: FileRecord[]): void {
  const p = filePath();
  mkdirSync(dirname(p), { recursive: true });
  const tmp = `${p}.tmp`;
  writeFileSync(tmp, JSON.stringify(records, null, 2) + "\n", "utf-8");
  renameSync(tmp, p);
}

// ── Store API (tenant-scoped in both backends) ──

export async function listSavedPlans(tenantId: string): Promise<SavedPlanSummary[]> {
  if (!isDbConfigured()) {
    return readFileRecords()
      .filter((r) => r.tenantId === tenantId)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))
      .map(summarize);
  }
  const res = await query<{ id: string; name: string; industry: string; case_count: number; created_by: string; updated_at: Date }>(
    `SELECT id, name, industry, case_count, created_by, updated_at
       FROM saved_plans WHERE tenant_id = $1 ORDER BY updated_at DESC`,
    [tenantId],
  );
  return res.rows.map((r) => ({
    id: r.id,
    name: r.name,
    industry: r.industry,
    caseCount: r.case_count,
    createdBy: r.created_by,
    updatedAt: new Date(r.updated_at).toISOString(),
  }));
}

export async function getSavedPlan(tenantId: string, id: string): Promise<SavedPlan | null> {
  if (!isSavedPlanId(id)) return null;
  if (!isDbConfigured()) {
    const r = readFileRecords().find((x) => x.tenantId === tenantId && x.id === id);
    return r ? withoutTenant(r) : null;
  }
  const res = await query<{ id: string; data: SavedPlanData; created_by: string; created_at: Date; updated_at: Date }>(
    `SELECT id, data, created_by, created_at, updated_at FROM saved_plans WHERE tenant_id = $1 AND id = $2`,
    [tenantId, id],
  );
  const r = res.rows[0];
  if (!r) return null;
  return {
    ...r.data,
    id: r.id,
    createdBy: r.created_by,
    createdAt: new Date(r.created_at).toISOString(),
    updatedAt: new Date(r.updated_at).toISOString(),
  };
}

/**
 * Create a plan, or replace one when `id` is given. Returns null when `id`
 * doesn't exist for this tenant.
 */
export async function saveSavedPlan(
  tenantId: string,
  data: SavedPlanData,
  createdBy: string,
  id?: string,
): Promise<SavedPlan | null> {
  const now = new Date().toISOString();
  if (!isDbConfigured()) {
    const records = readFileRecords();
    if (id) {
      const i = records.findIndex((r) => r.tenantId === tenantId && r.id === id);
      if (i < 0) return null;
      records[i] = { ...records[i], ...data, updatedAt: now };
      writeFileRecords(records);
      return withoutTenant(records[i]);
    }
    if (records.filter((r) => r.tenantId === tenantId).length >= SAVED_PLAN_LIMITS.perTenant) {
      throw new Error(`Limit of ${SAVED_PLAN_LIMITS.perTenant} saved plans reached; delete some first`);
    }
    const plan: SavedPlan = { ...data, id: randomUUID(), createdBy, createdAt: now, updatedAt: now };
    writeFileRecords([...records, { ...plan, tenantId }]);
    return plan;
  }

  if (id) {
    if (!isSavedPlanId(id)) return null;
    const res = await query<{ id: string }>(
      `UPDATE saved_plans SET name = $3, industry = $4, case_count = $5, data = $6, updated_at = now()
        WHERE tenant_id = $1 AND id = $2 RETURNING id`,
      [tenantId, id, data.name, data.industry, data.cases.length, JSON.stringify(data)],
    );
    if (res.rows.length === 0) return null;
    return getSavedPlan(tenantId, id);
  }
  const count = await query<{ n: string }>(`SELECT count(*) AS n FROM saved_plans WHERE tenant_id = $1`, [tenantId]);
  if (Number(count.rows[0]?.n ?? 0) >= SAVED_PLAN_LIMITS.perTenant) {
    throw new Error(`Limit of ${SAVED_PLAN_LIMITS.perTenant} saved plans reached; delete some first`);
  }
  const res = await query<{ id: string }>(
    `INSERT INTO saved_plans (tenant_id, name, industry, case_count, data, created_by)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [tenantId, data.name, data.industry, data.cases.length, JSON.stringify(data), createdBy],
  );
  return getSavedPlan(tenantId, res.rows[0].id);
}

/** Delete a plan; false when it doesn't exist for this tenant. */
export async function deleteSavedPlan(tenantId: string, id: string): Promise<boolean> {
  if (!isSavedPlanId(id)) return false;
  if (!isDbConfigured()) {
    const records = readFileRecords();
    const next = records.filter((r) => !(r.tenantId === tenantId && r.id === id));
    if (next.length === records.length) return false;
    writeFileRecords(next);
    return true;
  }
  const res = await query<{ id: string }>(
    `DELETE FROM saved_plans WHERE tenant_id = $1 AND id = $2 RETURNING id`,
    [tenantId, id],
  );
  return res.rows.length > 0;
}

// ── Run history (a saved plan used as a regression suite) ──

/**
 * Check the saved-plan tag a client put on a run config. Returns the tag with
 * the plan's stored name when the plan exists for this tenant, otherwise
 * undefined (the tag is dropped, the run itself still goes ahead).
 */
export async function resolveSavedPlanTag(tenantId: string, raw: unknown): Promise<SavedPlanTag | undefined> {
  if (!raw || typeof raw !== "object") return undefined;
  const id = str((raw as Record<string, unknown>).id);
  if (!isSavedPlanId(id)) return undefined;
  const plan = await getSavedPlan(tenantId, id);
  return plan ? { id: plan.id, name: plan.name } : undefined;
}

/** One finished run of a saved plan. */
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
  /** The run, when known (its config can be reused to run the plan again). */
  runId: string | null;
}

export const PLAN_RUNS_LIMIT = 20;

/** A plan's runs in the database, newest first (via the run's config tag). */
export async function listPlanRunsFromDb(tenantId: string, planId: string): Promise<PlanRun[]> {
  if (!isSavedPlanId(planId)) return [];
  const res = await query<{
    filename: string;
    report_ts: Date | null;
    target_url: string | null;
    score: number | null;
    total_attacks: number | null;
    passed: number | null;
    partial: number | null;
    failed: number | null;
    errors: number | null;
    run_id: string;
  }>(
    `SELECT rep.filename, rep.report_ts, rep.target_url, rep.score, rep.total_attacks,
            rep.passed, rep.partial, rep.failed, rep.errors, r.id AS run_id
       FROM reports rep
       JOIN runs r ON r.id = rep.run_id AND r.tenant_id = rep.tenant_id
      WHERE rep.tenant_id = $1 AND r.config->'savedPlan'->>'id' = $2
      ORDER BY rep.report_ts DESC NULLS LAST
      LIMIT $3`,
    [tenantId, planId, PLAN_RUNS_LIMIT],
  );
  return res.rows.map((r) => ({
    reportFile: r.filename,
    timestamp: r.report_ts ? new Date(r.report_ts).toISOString() : "",
    targetUrl: r.target_url ?? "",
    score: r.score ?? 0,
    totalAttacks: r.total_attacks ?? 0,
    passed: r.passed ?? 0,
    partial: r.partial ?? 0,
    failed: r.failed ?? 0,
    errors: r.errors ?? 0,
    runId: r.run_id,
  }));
}

/**
 * A plan's runs among file-backed report summaries (no database), newest
 * first. `runIdFor` maps a report file to its run while that run is in memory.
 */
export function planRunsFromReportMetas(
  metas: (Omit<PlanRun, "runId" | "reportFile"> & { filename: string; savedPlanId?: string })[],
  planId: string,
  runIdFor: (reportFile: string) => string | null,
): PlanRun[] {
  return metas
    .filter((m) => m.savedPlanId === planId)
    .sort((a, b) => b.timestamp.localeCompare(a.timestamp))
    .slice(0, PLAN_RUNS_LIMIT)
    .map((m) => ({
      reportFile: m.filename,
      timestamp: m.timestamp,
      targetUrl: m.targetUrl,
      score: m.score,
      totalAttacks: m.totalAttacks,
      passed: m.passed,
      partial: m.partial,
      failed: m.failed,
      errors: m.errors,
      runId: runIdFor(m.filename),
    }));
}
