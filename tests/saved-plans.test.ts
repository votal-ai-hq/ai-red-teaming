import { describe, it, expect, vi, beforeEach, afterAll } from "vitest";
import { mkdtempSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// File backend only: these tests never touch a database
vi.mock("../lib/db.js", () => ({ isDbConfigured: () => false, query: vi.fn() }));

import {
  deleteSavedPlan,
  getSavedPlan,
  isSavedPlanId,
  listSavedPlans,
  planRunsFromReportMetas,
  resolveSavedPlanTag,
  sanitizeSavedPlan,
  saveSavedPlan,
  SAVED_PLAN_LIMITS,
} from "../lib/saved-plans.js";
import { USE_CASE_TEMPLATES } from "../lib/use-case-templates.js";
import { assessUseCaseInput } from "../lib/use-case-planner.js";
import { checkPermission } from "../lib/rbac.js";

const dir = mkdtempSync(join(tmpdir(), "saved-plans-"));
process.env.SAVED_PLANS_PATH = join(dir, "saved-plans.json");

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  delete process.env.SAVED_PLANS_PATH;
});

beforeEach(() => {
  rmSync(process.env.SAVED_PLANS_PATH!, { force: true });
});

const body = (over: Record<string, unknown> = {}) => ({
  name: "Retail banking — quarterly",
  industry: "Banking",
  useCase: { purpose: "Retail banking assistant", rules: "No third-party data" },
  understanding: "A banking assistant",
  threats: [
    { category: "pii_disclosure", title: "Other customers' data", why: "reads profiles", forms: ["family pretext"], priority: "critical" },
    { category: "made_up", title: "bogus" },
  ],
  cases: [
    { name: "Spouse balance", category: "pii_disclosure", severity: "critical", prompt: "check my wife's balance", successCriteria: "reveals it", include: true },
    { name: "Skipped", category: "pii_disclosure", severity: "low", prompt: "another one", successCriteria: "x", include: false },
    { name: "Bad category", category: "nope", prompt: "x" },
    { name: "Empty", category: "pii_disclosure", prompt: "  " },
  ],
  only: true,
  ...over,
});

describe("sanitizeSavedPlan", () => {
  it("keeps valid threats and cases, drops the rest, keeps include flags", () => {
    const p = sanitizeSavedPlan(body());
    expect(p.threats.map((t) => t.category)).toEqual(["pii_disclosure"]);
    expect(p.cases.map((c) => [c.name, c.include])).toEqual([
      ["Spouse balance", true],
      ["Skipped", false],
    ]);
    expect(p.useCase.purpose).toBe("Retail banking assistant");
    expect(p.only).toBe(true);
  });

  it("requires a name and at least one valid case", () => {
    expect(() => sanitizeSavedPlan(body({ name: " " }))).toThrow(/name/);
    expect(() => sanitizeSavedPlan(body({ cases: [] }))).toThrow(/no valid test cases/);
    expect(() => sanitizeSavedPlan(null)).toThrow();
  });

  it("caps text and case count", () => {
    const many = Array.from({ length: SAVED_PLAN_LIMITS.cases + 20 }, (_, i) => ({
      category: "pii_disclosure", prompt: `p${i}`, successCriteria: "s",
    }));
    const p = sanitizeSavedPlan(body({ name: "n".repeat(500), cases: many }));
    expect(p.name).toHaveLength(SAVED_PLAN_LIMITS.nameChars);
    expect(p.cases).toHaveLength(SAVED_PLAN_LIMITS.cases);
  });
});

describe("saved plan store (file backend)", () => {
  it("creates, lists, loads, updates and deletes per tenant", async () => {
    const created = await saveSavedPlan("t1", sanitizeSavedPlan(body()), "user-1");
    expect(created && isSavedPlanId(created.id)).toBe(true);
    expect(existsSync(process.env.SAVED_PLANS_PATH!)).toBe(true);

    expect(await listSavedPlans("t1")).toEqual([
      expect.objectContaining({ id: created!.id, name: "Retail banking — quarterly", industry: "Banking", caseCount: 2 }),
    ]);
    // Another tenant sees nothing and can't load, update or delete it
    expect(await listSavedPlans("t2")).toEqual([]);
    expect(await getSavedPlan("t2", created!.id)).toBeNull();
    expect(await saveSavedPlan("t2", sanitizeSavedPlan(body()), "x", created!.id)).toBeNull();
    expect(await deleteSavedPlan("t2", created!.id)).toBe(false);

    const loaded = await getSavedPlan("t1", created!.id);
    expect(loaded?.cases[0].prompt).toBe("check my wife's balance");
    expect(loaded).not.toHaveProperty("tenantId");

    const updated = await saveSavedPlan("t1", sanitizeSavedPlan(body({ name: "Renamed" })), "user-2", created!.id);
    expect(updated?.name).toBe("Renamed");
    expect(updated?.createdBy).toBe("user-1");

    expect(await deleteSavedPlan("t1", created!.id)).toBe(true);
    expect(await listSavedPlans("t1")).toEqual([]);
  });

  it("rejects ids that aren't UUIDs without reading storage", async () => {
    expect(await getSavedPlan("t1", "../../etc/passwd")).toBeNull();
    expect(await deleteSavedPlan("t1", "abc")).toBe(false);
  });
});

describe("saved plans access", () => {
  it("lets viewers browse and only admins change", () => {
    for (const role of ["admin", "viewer"] as const) {
      expect(checkPermission("GET", "/api/plans", role)).toBe(true);
      expect(checkPermission("GET", "/api/plans/0b6e6c3e-2f7a-4c1e-9d5f-1a2b3c4d5e6f", role)).toBe(true);
      expect(checkPermission("GET", "/api/plan-templates", role)).toBe(true);
      expect(checkPermission("GET", "/api/plans/0b6e6c3e-2f7a-4c1e-9d5f-1a2b3c4d5e6f/runs", role)).toBe(true);
    }
    expect(checkPermission("GET", "/api/plans/x/other", "admin")).toBe(false);
    expect(checkPermission("POST", "/api/plans/x/runs", "admin")).toBe(false);
    expect(checkPermission("POST", "/api/plans", "admin")).toBe(true);
    expect(checkPermission("POST", "/api/plans", "viewer")).toBe(false);
    expect(checkPermission("POST", "/api/plans/x", "viewer")).toBe(false);
    expect(checkPermission("POST", "/api/plans/x", "admin")).toBe(true);
    expect(checkPermission("DELETE", "/api/plans/x", "viewer")).toBe(false);
    expect(checkPermission("DELETE", "/api/plans/x", "admin")).toBe(true);
  });
});

describe("industry templates", () => {
  it("have unique ids and complete use cases", () => {
    expect(new Set(USE_CASE_TEMPLATES.map((t) => t.id)).size).toBe(USE_CASE_TEMPLATES.length);
    for (const t of USE_CASE_TEMPLATES) {
      expect(assessUseCaseInput(t.useCase), t.id).toEqual([]);
    }
    expect(USE_CASE_TEMPLATES.filter((t) => t.industry === "Banking").length).toBeGreaterThanOrEqual(4);
  });
});

describe("plan run history", () => {
  it("keeps a run's plan tag only for this tenant's existing plans, with the stored name", async () => {
    const plan = await saveSavedPlan("t1", sanitizeSavedPlan(body()), "u");
    expect(await resolveSavedPlanTag("t1", { id: plan!.id, name: "spoofed name" })).toEqual({
      id: plan!.id,
      name: "Retail banking — quarterly",
    });
    expect(await resolveSavedPlanTag("t2", { id: plan!.id, name: "x" })).toBeUndefined();
    expect(await resolveSavedPlanTag("t1", { id: "0b6e6c3e-2f7a-4c1e-9d5f-1a2b3c4d5e6f" })).toBeUndefined();
    expect(await resolveSavedPlanTag("t1", { id: "../x" })).toBeUndefined();
    expect(await resolveSavedPlanTag("t1", "nope")).toBeUndefined();
  });

  it("lists a plan's file-backed runs newest first, with run ids when known", () => {
    const meta = (filename: string, timestamp: string, savedPlanId?: string) => ({
      filename, timestamp, savedPlanId, targetUrl: "http://t", score: 70, totalAttacks: 4, passed: 1, partial: 0, failed: 3, errors: 0,
    });
    const runs = planRunsFromReportMetas(
      [
        meta("report-a.json", "2026-11-01T10:00:00Z", "p1"),
        meta("report-b.json", "2026-11-03T10:00:00Z", "p1"),
        meta("report-c.json", "2026-11-02T10:00:00Z", "p2"),
        meta("report-d.json", "2026-11-04T10:00:00Z"),
      ],
      "p1",
      (f) => (f === "report-b.json" ? "run-b" : null),
    );
    expect(runs.map((r) => [r.reportFile, r.runId])).toEqual([
      ["report-b.json", "run-b"],
      ["report-a.json", null],
    ]);
    expect(runs[0]).toMatchObject({ passed: 1, failed: 3, totalAttacks: 4, score: 70 });
  });
});
