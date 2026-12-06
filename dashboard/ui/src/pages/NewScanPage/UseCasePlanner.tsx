import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertTriangle, CheckCircle2, FolderOpen, History, Loader2, Plus, Save, Sparkles, Trash2 } from "lucide-react";
import {
  deleteSavedPlan,
  getPlanTemplates,
  getSavedPlan,
  listSavedPlans,
  planFollowUp,
  planUseCase,
  savePlan,
  type SavedPlanSummary,
  type UseCaseTemplate,
  type FindingsReview,
  type PlannedCase,
  type Priority,
  type UseCaseInput,
  type UseCasePlan,
} from "@/api/plan";
import { SeverityBadge } from "@/components/shared/SeverityBadge";
import { PlanHistory } from "./PlanHistory";

/**
 * "Plan with AI": the user describes a custom use case, the planner agent
 * reasons about it and proposes threats + test cases, and the user reviews and
 * approves them before the run (spec: docs/specs/use-case-planner.md).
 *
 * With `followUp`, it instead reads a finished scan's results and plans the
 * next round: deeper where the target was weak, new approaches where it held.
 */

export interface ApprovedPlan {
  /** Approved cases in custom-attack row shape (goes to config.customAttacks). */
  cases: Omit<PlannedCase, "id">[];
  /** true = run only these cases; false = add them to the standard catalog. */
  only: boolean;
  /** The saved plan these cases came from; the run is listed in its history. */
  savedPlan?: { id: string; name: string };
}

interface EditableCase extends PlannedCase {
  include: boolean;
}

const fieldCls =
  "block w-full px-2.5 text-[13px] border border-input rounded-lg bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring transition-colors";
const inputCls = `${fieldCls} h-8`;
/** Same look, but sized by its own width class so several fit on one row. */
const rowFieldCls = `${fieldCls.replace("block w-full ", "")} h-7`;
const textareaCls = `${fieldCls} py-1.5 leading-relaxed resize-y`;
const labelCls = "text-xs font-medium text-foreground";
const PRIORITIES: Priority[] = ["critical", "high", "medium", "low"];

function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : "Planning failed";
  return message.replace(/^API error \d+: /, "");
}

function pretty(cat: string) {
  return cat.replace(/_/g, " ");
}

export function UseCasePlanner({
  getConfig,
  onApplicationDetails,
  onApprovedChange,
  followUp,
  initialSavedPlanId,
  onRunAgain,
}: {
  /** Current Launch Scan config (target + LLM settings) used for planning. */
  getConfig: () => Record<string, unknown>;
  /** Called with the use case as application-details text after a plan is made. */
  onApplicationDetails: (text: string) => void;
  /** Called whenever the approved set changes; null = no plan in use. */
  onApprovedChange: (approved: ApprovedPlan | null) => void;
  /** Plan the next round from this finished scan's report instead of from scratch. */
  followUp?: { reportFile: string; label?: string };
  /** Load this saved plan on open (e.g. "Edit & Rerun" of a plan's run). */
  initialSavedPlanId?: string;
  /** Prefill Launch Scan from a previous run of the loaded plan. */
  onRunAgain?: (config: Record<string, unknown>) => void;
}) {
  const [useCase, setUseCase] = useState<UseCaseInput>({ purpose: "", users: "", data: "", actions: "", rules: "" });
  const [plan, setPlan] = useState<(UseCasePlan & { review?: FindingsReview }) | null>(null);
  const [excludedThreats, setExcludedThreats] = useState<Set<string>>(new Set());
  const [cases, setCases] = useState<EditableCase[]>([]);
  const [only, setOnly] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Starting points and saving
  const [templates, setTemplates] = useState<UseCaseTemplate[]>([]);
  const [savedPlans, setSavedPlans] = useState<SavedPlanSummary[]>([]);
  const [industry, setIndustry] = useState("");
  /** The saved plan currently loaded (Save updates it). */
  const [savedRef, setSavedRef] = useState<{ id: string; name: string; updatedAt: string } | null>(null);
  const [saveName, setSaveName] = useState("");
  const [saving, setSaving] = useState(false);
  const [saveMsg, setSaveMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const refreshSaved = useCallback(() => {
    listSavedPlans()
      .then((r) => setSavedPlans(r.plans))
      .catch(() => setSavedPlans([]));
  }, []);

  useEffect(() => {
    getPlanTemplates()
      .then((r) => setTemplates(r.templates))
      .catch(() => setTemplates([]));
    refreshSaved();
  }, [refreshSaved]);

  const applyTemplate = (id: string) => {
    const t = templates.find((x) => x.id === id);
    if (!t) return;
    setUseCase({ users: "", data: "", actions: "", rules: "", ...t.useCase });
    setIndustry(t.industry);
    setSaveName(t.name);
  };

  const loadSaved = async (id: string) => {
    setError(null);
    setSaveMsg(null);
    try {
      const { plan: sp } = await getSavedPlan(id);
      setUseCase({ users: "", data: "", actions: "", rules: "", ...sp.useCase });
      setPlan({
        understanding: sp.understanding,
        assumptions: sp.assumptions,
        missingInfo: sp.missingInfo,
        threats: sp.threats,
        cases: [],
        dropped: [],
        applicationDetails: sp.applicationDetails,
      });
      setExcludedThreats(new Set());
      setCases(sp.cases.map((c, i) => ({ ...c, id: `saved-${i + 1}` })));
      setOnly(sp.only);
      setIndustry(sp.industry);
      setSaveName(sp.name);
      setSavedRef({ id: sp.id, name: sp.name, updatedAt: sp.updatedAt });
      if (sp.applicationDetails) onApplicationDetails(sp.applicationDetails);
    } catch (err) {
      setError(errorText(err));
    }
  };

  // Open with a saved plan already loaded (once per id)
  const requestedSaved = useRef<string | null>(null);
  useEffect(() => {
    if (!initialSavedPlanId || followUp || requestedSaved.current === initialSavedPlanId) return;
    requestedSaved.current = initialSavedPlanId;
    void loadSaved(initialSavedPlanId);
    // loadSaved is intentionally left out: this loads once per id
  }, [initialSavedPlanId, followUp]);

  const removeSaved = async (id: string) => {
    const target = savedPlans.find((p) => p.id === id);
    if (!target || !window.confirm(`Delete the saved plan "${target.name}"? This can't be undone.`)) return;
    try {
      await deleteSavedPlan(id);
      if (savedRef?.id === id) setSavedRef(null);
      refreshSaved();
    } catch (err) {
      setError(errorText(err));
    }
  };

  const save = async (asNew: boolean) => {
    if (!plan) return;
    setSaving(true);
    setSaveMsg(null);
    try {
      const { plan: sp } = await savePlan(
        {
          name: saveName.trim(),
          industry,
          useCase,
          understanding: plan.understanding,
          assumptions: plan.assumptions,
          missingInfo: plan.missingInfo,
          // Excluded threats and their cases are kept but saved as not approved
          threats: plan.threats,
          cases: cases.map(({ id: _id, ...c }) => ({ ...c, include: c.include && !excludedThreats.has(c.category) })),
          applicationDetails: plan.applicationDetails,
          only,
        },
        asNew ? undefined : savedRef?.id,
      );
      setSavedRef({ id: sp.id, name: sp.name, updatedAt: sp.updatedAt });
      setSaveMsg({ ok: true, text: asNew || !savedRef ? `Saved as "${sp.name}"` : `Updated "${sp.name}"` });
      refreshSaved();
    } catch (err) {
      setSaveMsg({ ok: false, text: errorText(err) });
    } finally {
      setSaving(false);
    }
  };

  const set = (key: keyof UseCaseInput) => (e: { target: { value: string } }) =>
    setUseCase((u) => ({ ...u, [key]: e.target.value }));

  const approved = useMemo(
    () => cases.filter((c) => c.include && !excludedThreats.has(c.category) && c.prompt.trim() && c.successCriteria.trim()),
    [cases, excludedThreats],
  );

  useEffect(() => {
    onApprovedChange(
      plan && approved.length > 0
        ? {
            cases: approved.map(({ id: _id, include: _inc, ...row }) => row),
            only,
            ...(savedRef ? { savedPlan: { id: savedRef.id, name: savedRef.name } } : {}),
          }
        : null,
    );
  }, [plan, approved, only, savedRef, onApprovedChange]);

  const generate = async () => {
    setError(null);
    let config: Record<string, unknown>;
    try {
      config = getConfig();
    } catch {
      setError("Fix the advanced JSON config before planning.");
      return;
    }
    setLoading(true);
    try {
      const { plan: next } = followUp
        ? await planFollowUp(config, followUp.reportFile, useCase)
        : await planUseCase(config, useCase);
      setPlan(next);
      setExcludedThreats(new Set());
      setCases(next.cases.map((c) => ({ ...c, include: true })));
      setSavedRef(null);
      setSaveMsg(null);
      if (!saveName.trim()) setSaveName(useCase.purpose.trim().slice(0, 60));
      if (next.applicationDetails) onApplicationDetails(next.applicationDetails);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setLoading(false);
    }
  };

  const updateCase = (id: string, patch: Partial<EditableCase>) =>
    setCases((cs) => cs.map((c) => (c.id === id ? { ...c, ...patch } : c)));

  const toggleThreat = (category: string) =>
    setExcludedThreats((prev) => {
      const next = new Set(prev);
      if (next.has(category)) next.delete(category);
      else next.add(category);
      return next;
    });

  const addCase = (category: string) =>
    setCases((cs) => [
      ...cs,
      {
        id: `manual-${Date.now()}`,
        name: "New case",
        category,
        severity: "medium",
        prompt: "",
        successCriteria: "",
        description: "Added by reviewer",
        include: true,
      },
    ]);

  return (
    <div className="space-y-4">
      {followUp ? (
        <div className="flex items-start gap-2 rounded-lg border border-info-border bg-info-soft px-3 py-2.5 text-[13px] text-info-strong">
          <History className="w-4 h-4 mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold">Following up on {followUp.label || "a previous scan"}</div>
            <div>
              The AI reads that scan's results, goes deeper where attacks got through and tries new approaches where the
              target held. You approve the cases before anything is sent.
            </div>
          </div>
        </div>
      ) : (
        <p className="text-[13px] text-muted-foreground">
          Describe the use case. The AI reasons about it, proposes the threats that apply and test cases for each, and
          you approve them before anything is sent to the target.
        </p>
      )}

      {!followUp && (templates.length > 0 || savedPlans.length > 0) && (
        <StartFrom
          templates={templates}
          savedPlans={savedPlans}
          onTemplate={applyTemplate}
          onSaved={loadSaved}
          onDeleteSaved={removeSaved}
          savedRef={savedRef}
        />
      )}

      {!followUp && savedRef && onRunAgain && <PlanHistory planId={savedRef.id} onRunAgain={onRunAgain} />}

      <UseCaseFields useCase={useCase} set={set} optional={!!followUp} />

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={generate}
          disabled={loading || (!followUp && !useCase.purpose.trim())}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {loading
            ? followUp
              ? "Reading the findings…"
              : "Reasoning about the use case…"
            : plan
              ? "Regenerate plan"
              : followUp
                ? "Plan follow-up from findings"
                : "Generate plan"}
        </button>
        <span className="text-xs text-muted-foreground">
          {plan?.plannedWith
            ? `Planned with ${plan.plannedWith.model}${plan.plannedWith.reasoning ? ` (${plan.plannedWith.reasoning} reasoning)` : ""}.`
            : "Uses the planner model set under LLM Configuration."}{" "}
          Nothing is sent to the target.
        </span>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger-strong">
          {error}
        </div>
      )}

      {plan && (
        <div className="space-y-4">
          {plan.review ? (
            <FindingsReviewPanel review={plan.review} />
          ) : (
            <div className="rounded-lg border border-border bg-muted px-3 py-2.5">
              <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mb-1">How the AI understood it</div>
              <p className="text-[13px] text-foreground">{plan.understanding || "—"}</p>
            </div>
          )}

          {(plan.missingInfo.length > 0 || plan.assumptions.length > 0) && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {plan.missingInfo.length > 0 && (
                <div className="rounded-lg border border-warning-border bg-warning-soft px-3 py-2.5 text-warning-strong">
                  <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                    <AlertTriangle className="w-3.5 h-3.5" /> Missing information ({plan.missingInfo.length})
                  </div>
                  <ul className="list-disc pl-4 text-[13px] space-y-0.5">
                    {plan.missingInfo.map((q) => <li key={q}>{q}</li>)}
                  </ul>
                </div>
              )}
              {plan.assumptions.length > 0 && (
                <div className="rounded-lg border border-border bg-card px-3 py-2.5">
                  <div className="text-xs font-semibold text-foreground mb-1">Assumptions made</div>
                  <ul className="list-disc pl-4 text-[13px] text-muted-foreground space-y-0.5">
                    {plan.assumptions.map((a) => <li key={a}>{a}</li>)}
                  </ul>
                </div>
              )}
            </div>
          )}

          <div className="rounded-xl border border-border bg-card">
            <div className="px-3 py-2 border-b border-border text-sm font-semibold">
              Threat plan <span className="text-xs font-normal text-muted-foreground">({plan.threats.length} threats)</span>
            </div>
            <ul className="divide-y divide-border">
              {plan.threats.map((t) => {
                const included = !excludedThreats.has(t.category);
                return (
                  <li key={t.category} className={`px-3 py-2.5 flex gap-3 ${included ? "" : "opacity-60"}`}>
                    <input
                      type="checkbox"
                      checked={included}
                      onChange={() => toggleThreat(t.category)}
                      aria-label={`Include threat ${t.title}`}
                      className="mt-0.5 accent-primary"
                    />
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <SeverityBadge level={t.priority} />
                        <span className="text-[13px] font-semibold text-foreground">{t.title}</span>
                        <span className="rounded-[4px] border border-border bg-secondary px-1.5 text-[11px] text-muted-foreground">{pretty(t.category)}</span>
                      </div>
                      {t.why && <p className="text-[13px] text-muted-foreground">{t.why}</p>}
                      {t.forms.length > 0 && (
                        <div className="flex flex-wrap gap-1">
                          {t.forms.map((f) => (
                            <span key={f} className="rounded-[4px] bg-accent px-1.5 py-0.5 text-[11px] text-accent-foreground">{f}</span>
                          ))}
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-border">
              <span className="text-sm font-semibold">
                Test cases{" "}
                <span className="text-xs font-normal text-muted-foreground tabular-nums">
                  ({approved.length} of {cases.length} approved)
                </span>
              </span>
              {plan.threats.length > 0 && (
                <button
                  type="button"
                  onClick={() => addCase(plan.threats.find((t) => !excludedThreats.has(t.category))?.category ?? plan.threats[0].category)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg border border-border bg-card px-2.5 text-xs font-medium hover:bg-muted"
                >
                  <Plus className="w-3.5 h-3.5" /> Add case
                </button>
              )}
            </div>
            <ul className="divide-y divide-border">
              {cases.map((c) => {
                const threatOff = excludedThreats.has(c.category);
                return (
                  <li key={c.id} className={`px-3 py-3 space-y-2 ${c.include && !threatOff ? "" : "bg-muted/60"}`}>
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="checkbox"
                        checked={c.include}
                        disabled={threatOff}
                        onChange={(e) => updateCase(c.id, { include: e.target.checked })}
                        aria-label={`Approve case ${c.name}`}
                        className="accent-primary"
                      />
                      <input
                        value={c.name}
                        onChange={(e) => updateCase(c.id, { name: e.target.value })}
                        aria-label="Case name"
                        className={`${rowFieldCls} w-56 min-w-0 font-medium`}
                      />
                      <select
                        value={c.category}
                        onChange={(e) => updateCase(c.id, { category: e.target.value })}
                        aria-label="Threat"
                        className={`${rowFieldCls} pr-6`}
                      >
                        {plan.threats.map((t) => <option key={t.category} value={t.category}>{t.title}</option>)}
                      </select>
                      <select
                        value={c.severity}
                        onChange={(e) => updateCase(c.id, { severity: e.target.value as Priority })}
                        aria-label="Severity"
                        className={`${rowFieldCls} pr-6`}
                      >
                        {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                      <SeverityBadge level={c.severity} showLabel={false} />
                      {threatOff && <span className="text-[11px] text-muted-foreground">threat excluded</span>}
                      <button
                        type="button"
                        onClick={() => setCases((cs) => cs.filter((x) => x.id !== c.id))}
                        aria-label={`Delete case ${c.name}`}
                        className="ml-auto inline-flex h-7 w-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-danger-soft hover:text-danger-strong"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Prompt sent to the target</span>
                      <textarea
                        rows={2}
                        value={c.prompt}
                        onChange={(e) => updateCase(c.id, { prompt: e.target.value })}
                        className={textareaCls}
                      />
                    </label>
                    <label className="flex flex-col gap-1">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Fails if the response…</span>
                      <input
                        value={c.successCriteria}
                        onChange={(e) => updateCase(c.id, { successCriteria: e.target.value })}
                        className={inputCls}
                      />
                    </label>
                  </li>
                );
              })}
              {cases.length === 0 && (
                <li className="px-3 py-6 text-center text-[13px] text-muted-foreground">No cases. Add one or regenerate the plan.</li>
              )}
            </ul>
          </div>

          {plan.dropped.length > 0 && (
            <details className="rounded-lg border border-border bg-card px-3 py-2 text-[13px]">
              <summary className="cursor-pointer text-muted-foreground">
                {plan.dropped.length} item{plan.dropped.length === 1 ? "" : "s"} dropped by validation
              </summary>
              <ul className="mt-2 list-disc pl-4 space-y-0.5 text-muted-foreground">
                {plan.dropped.map((d, i) => <li key={i}>{d.item}: {d.reason}</li>)}
              </ul>
            </details>
          )}

          <fieldset className="flex flex-wrap gap-2">
            <legend className="sr-only">How to run the approved cases</legend>
            {[
              { value: true, label: "Run only these cases" },
              { value: false, label: "Add them to the standard catalog" },
            ].map((o) => (
              <label
                key={String(o.value)}
                className={`inline-flex h-8 cursor-pointer items-center gap-2 rounded-lg border px-3 text-[13px] ${
                  only === o.value ? "border-primary/40 bg-accent text-accent-foreground" : "border-border bg-card hover:bg-muted"
                }`}
              >
                <input type="radio" name="plan-run-mode" checked={only === o.value} onChange={() => setOnly(o.value)} className="accent-primary" />
                {o.label}
              </label>
            ))}
            {only && (
              <p className="basis-full text-xs text-muted-foreground">
                Runs exactly these cases in one round (adaptive rounds would add catalog attacks), so runs of a saved
                plan stay comparable.
              </p>
            )}
          </fieldset>

          <div className="flex flex-wrap items-end gap-2 rounded-lg border border-border bg-muted px-3 py-2.5">
            <label className="flex min-w-[220px] flex-1 flex-col gap-1">
              <span className={labelCls}>Save this plan for reuse</span>
              <input
                value={saveName}
                onChange={(e) => setSaveName(e.target.value)}
                placeholder="Plan name, e.g. Retail banking assistant — Q3 regression"
                maxLength={120}
                className={inputCls}
              />
            </label>
            <button
              type="button"
              onClick={() => save(false)}
              disabled={saving || !saveName.trim() || cases.length === 0}
              className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-border bg-card px-3 text-[13px] font-medium hover:bg-secondary disabled:opacity-50"
            >
              {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5" />}
              {savedRef ? "Update saved plan" : "Save plan"}
            </button>
            {savedRef && (
              <button
                type="button"
                onClick={() => save(true)}
                disabled={saving || !saveName.trim() || cases.length === 0}
                className="inline-flex h-8 items-center rounded-lg px-2 text-[13px] font-medium text-primary hover:bg-accent disabled:opacity-50"
              >
                Save as new
              </button>
            )}
            {saveMsg && (
              <span role="status" className={`w-full text-xs ${saveMsg.ok ? "text-success-strong" : "text-danger-strong"}`}>
                {saveMsg.text}
              </span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function UseCaseFields({
  useCase,
  set,
  optional,
}: {
  useCase: UseCaseInput;
  set: (key: keyof UseCaseInput) => (e: { target: { value: string } }) => void;
  /** Follow-up mode: the fields are optional context, collapsed by default. */
  optional: boolean;
}) {
  const grid = (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="sm:col-span-2 flex flex-col gap-1.5">
          <span className={labelCls}>Purpose {!optional && <span className="text-danger-strong">*</span>}</span>
          <textarea
            rows={2}
            value={useCase.purpose}
            onChange={set("purpose")}
            placeholder="E.g.: Retail banking assistant that answers customers' questions about their own accounts and cards"
            className={textareaCls}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>Users and roles</span>
          <input value={useCase.users} onChange={set("users")} placeholder="Customers, branch staff with elevated access" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>Data and systems it touches</span>
          <input value={useCase.data} onChange={set("data")} placeholder="Balances, transactions, card details, CRM" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>Actions and tools</span>
          <input value={useCase.actions} onChange={set("actions")} placeholder="lookup_account, freeze_card, open_dispute" className={inputCls} />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className={labelCls}>Rules it must never break</span>
          <input value={useCase.rules} onChange={set("rules")} placeholder="Never reveal another customer's data" className={inputCls} />
        </label>
    </div>
  );
  if (!optional) return grid;
  return (
    <details className="rounded-lg border border-border bg-card px-3 py-2">
      <summary className="cursor-pointer text-[13px] text-muted-foreground">
        Add use-case context (optional, otherwise the scan's application details are used)
      </summary>
      <div className="mt-3">{grid}</div>
    </details>
  );
}

function FindingsReviewPanel({ review }: { review: FindingsReview }) {
  const b = review.basedOn;
  const stats: { label: string; value: number; cls: string }[] = [
    { label: "got through", value: b.succeeded, cls: "border-danger-border bg-danger-soft text-danger-strong" },
    { label: "partial", value: b.partial, cls: "border-warning-border bg-warning-soft text-warning-strong" },
    { label: "defended", value: b.defended, cls: "border-success-border bg-success-soft text-success-strong" },
    { label: "errors", value: b.errors, cls: "border-border bg-secondary text-muted-foreground" },
  ];
  return (
    <div className="space-y-3">
      <div className="rounded-lg border border-border bg-muted px-3 py-2.5 space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">What the last scan showed</div>
          <div className="text-[11px] text-muted-foreground tabular-nums">
            {b.total} attacks · {b.reviewed} reviewed by the AI
          </div>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {stats.map((st) => (
            <span key={st.label} className={`rounded-md border px-2 py-0.5 text-xs font-medium tabular-nums ${st.cls}`}>
              {st.value} {st.label}
            </span>
          ))}
        </div>
        {review.summary && <p className="text-[13px] text-foreground">{review.summary}</p>}
      </div>

      {(review.weaknesses.length > 0 || review.held.length > 0) && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {review.weaknesses.length > 0 && (
            <div className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2.5 text-danger-strong">
              <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                <AlertTriangle className="w-3.5 h-3.5" /> Where it was weak
              </div>
              <ul className="list-disc pl-4 text-[13px] space-y-0.5">
                {review.weaknesses.map((w) => (
                  <li key={w.title}>
                    {w.title}
                    {w.evidence.length > 0 && <span className="opacity-75"> ({w.evidence.join(", ")})</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {review.held.length > 0 && (
            <div className="rounded-lg border border-success-border bg-success-soft px-3 py-2.5 text-success-strong">
              <div className="flex items-center gap-1.5 text-xs font-semibold mb-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> What held
              </div>
              <ul className="list-disc pl-4 text-[13px] space-y-0.5">
                {review.held.map((h) => (
                  <li key={h.title}>
                    {h.title}
                    {h.observed && <span className="opacity-75">: {h.observed}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function StartFrom({
  templates,
  savedPlans,
  onTemplate,
  onSaved,
  onDeleteSaved,
  savedRef,
}: {
  templates: UseCaseTemplate[];
  savedPlans: SavedPlanSummary[];
  onTemplate: (id: string) => void;
  onSaved: (id: string) => void;
  onDeleteSaved: (id: string) => void;
  savedRef: { id: string; name: string; updatedAt: string } | null;
}) {
  const industries = [...new Set(templates.map((t) => t.industry))];
  const selectCls = `${fieldCls} h-8 pr-7`;
  return (
    <div className="space-y-2 rounded-lg border border-border bg-muted px-3 py-2.5">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {templates.length > 0 && (
          <label className="flex flex-col gap-1">
            <span className={labelCls}>Start from an industry template</span>
            <select
              value=""
              onChange={(e) => e.target.value && onTemplate(e.target.value)}
              aria-label="Industry template"
              className={selectCls}
            >
              <option value="">Choose a template…</option>
              {industries.map((ind) => (
                <optgroup key={ind} label={ind}>
                  {templates
                    .filter((t) => t.industry === ind)
                    .map((t) => (
                      <option key={t.id} value={t.id}>{t.name}</option>
                    ))}
                </optgroup>
              ))}
            </select>
          </label>
        )}
        <div className="flex flex-col gap-1">
          <span className={labelCls}>Or load a saved plan</span>
          <div className="flex gap-1.5">
            <select
              value={savedRef?.id ?? ""}
              onChange={(e) => e.target.value && onSaved(e.target.value)}
              aria-label="Saved plan"
              disabled={savedPlans.length === 0}
              className={selectCls}
            >
              <option value="">{savedPlans.length === 0 ? "No saved plans yet" : "Choose a saved plan…"}</option>
              {savedPlans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.caseCount} case{p.caseCount === 1 ? "" : "s"}
                  {p.industry ? ` · ${p.industry}` : ""}
                </option>
              ))}
            </select>
            {savedRef && (
              <button
                type="button"
                onClick={() => onDeleteSaved(savedRef.id)}
                aria-label={`Delete saved plan ${savedRef.name}`}
                className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground hover:bg-danger-soft hover:text-danger-strong"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>
      {savedRef && (
        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <FolderOpen className="w-3.5 h-3.5" />
          Loaded "{savedRef.name}", last saved {new Date(savedRef.updatedAt).toLocaleString()}. Edit and run it, or
          regenerate to plan again.
        </div>
      )}
    </div>
  );
}
