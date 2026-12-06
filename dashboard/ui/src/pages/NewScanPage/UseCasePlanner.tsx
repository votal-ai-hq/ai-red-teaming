import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, Plus, Sparkles, Trash2 } from "lucide-react";
import { planUseCase, type PlannedCase, type Priority, type UseCaseInput, type UseCasePlan } from "@/api/plan";
import { SeverityBadge } from "@/components/shared/SeverityBadge";

/**
 * "Plan with AI": the user describes a custom use case, the planner agent
 * reasons about it and proposes threats + test cases, and the user reviews and
 * approves them before the run (spec: docs/specs/use-case-planner.md).
 */

export interface ApprovedPlan {
  /** Approved cases in custom-attack row shape (goes to config.customAttacks). */
  cases: Omit<PlannedCase, "id">[];
  /** true = run only these cases; false = add them to the standard catalog. */
  only: boolean;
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
}: {
  /** Current Launch Scan config (target + LLM settings) used for planning. */
  getConfig: () => Record<string, unknown>;
  /** Called with the use case as application-details text after a plan is made. */
  onApplicationDetails: (text: string) => void;
  /** Called whenever the approved set changes; null = no plan in use. */
  onApprovedChange: (approved: ApprovedPlan | null) => void;
}) {
  const [useCase, setUseCase] = useState<UseCaseInput>({ purpose: "", users: "", data: "", actions: "", rules: "" });
  const [plan, setPlan] = useState<UseCasePlan | null>(null);
  const [excludedThreats, setExcludedThreats] = useState<Set<string>>(new Set());
  const [cases, setCases] = useState<EditableCase[]>([]);
  const [only, setOnly] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const set = (key: keyof UseCaseInput) => (e: { target: { value: string } }) =>
    setUseCase((u) => ({ ...u, [key]: e.target.value }));

  const approved = useMemo(
    () => cases.filter((c) => c.include && !excludedThreats.has(c.category) && c.prompt.trim() && c.successCriteria.trim()),
    [cases, excludedThreats],
  );

  useEffect(() => {
    onApprovedChange(
      plan && approved.length > 0
        ? { cases: approved.map(({ id: _id, include: _inc, ...row }) => row), only }
        : null,
    );
  }, [plan, approved, only, onApprovedChange]);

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
      const { plan: next } = await planUseCase(config, useCase);
      setPlan(next);
      setExcludedThreats(new Set());
      setCases(next.cases.map((c) => ({ ...c, include: true })));
      onApplicationDetails(next.applicationDetails);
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
      <p className="text-[13px] text-muted-foreground">
        Describe the use case. The AI reasons about it, proposes the threats that apply and test cases for each, and
        you approve them before anything is sent to the target.
      </p>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="sm:col-span-2 flex flex-col gap-1.5">
          <span className={labelCls}>Purpose <span className="text-danger-strong">*</span></span>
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

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          onClick={generate}
          disabled={loading || !useCase.purpose.trim()}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
        >
          {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4" />}
          {loading ? "Reasoning about the use case…" : plan ? "Regenerate plan" : "Generate plan"}
        </button>
        <span className="text-xs text-muted-foreground">Uses the model set under LLM Configuration. Nothing is sent to the target.</span>
      </div>

      {error && (
        <div role="alert" className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2 text-[13px] text-danger-strong">
          {error}
        </div>
      )}

      {plan && (
        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-muted px-3 py-2.5">
            <div className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground mb-1">How the AI understood it</div>
            <p className="text-[13px] text-foreground">{plan.understanding || "—"}</p>
          </div>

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
          </fieldset>
        </div>
      )}
    </div>
  );
}
