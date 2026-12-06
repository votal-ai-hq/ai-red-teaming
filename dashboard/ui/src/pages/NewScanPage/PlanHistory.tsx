import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { ArrowRight, GitCompareArrows, History, Loader2, RotateCcw, TrendingDown, TrendingUp } from "lucide-react";
import { listPlanRuns, type PlanRun } from "@/api/plan";
import { getReport } from "@/api/reports";
import { getRun } from "@/api/runs";
import { diffReports, type ReportDiff } from "@/lib/report-diff";
import { reportToAttacks } from "@/lib/report-attacks";

/**
 * Run history of a saved plan: every finished run of it, what changed since
 * the previous run, and one click to compare two runs or run it again on the
 * last target. Turns a saved plan into a regression suite.
 */

const SHOWN = 5;

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "—" : d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
}

function pretty(cat: string) {
  return cat.replace(/_/g, " ");
}

/** Attacks that got through, fully or partly. */
function vulnerable(r: PlanRun) {
  return r.passed + r.partial;
}

export function PlanHistory({
  planId,
  onRunAgain,
}: {
  planId: string;
  /** Prefill Launch Scan with this run's config (target, auth, settings). */
  onRunAgain: (config: Record<string, unknown>) => void;
}) {
  const navigate = useNavigate();
  const [runs, setRuns] = useState<PlanRun[] | null>(null);
  const [error, setError] = useState(false);
  const [diff, setDiff] = useState<ReportDiff | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [rerunError, setRerunError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setRuns(null);
    setDiff(null);
    setError(false);
    listPlanRuns(planId)
      .then(({ runs: list }) => {
        if (cancelled) return;
        setRuns(list);
        // What changed between the last two runs, case by case
        if (list.length >= 2) {
          Promise.all([getReport(list[1].reportFile), getReport(list[0].reportFile)])
            .then(([prev, latest]) => {
              if (!cancelled) setDiff(diffReports(reportToAttacks(prev), reportToAttacks(latest)));
            })
            .catch(() => {});
        }
      })
      .catch(() => !cancelled && setError(true));
    return () => {
      cancelled = true;
    };
  }, [planId]);

  const compare = (prev: PlanRun, next: PlanRun) =>
    navigate(`/reports/compare?a=${encodeURIComponent(prev.reportFile)}&b=${encodeURIComponent(next.reportFile)}`);

  const runAgain = async (run: PlanRun) => {
    if (!run.runId) return;
    setRerunning(true);
    setRerunError(null);
    try {
      const detail = await getRun(run.runId, 0, true);
      if (!detail.config) throw new Error("no config");
      onRunAgain(detail.config as Record<string, unknown>);
    } catch {
      setRerunError("That run's settings are no longer available; set the target above and start the scan.");
    } finally {
      setRerunning(false);
    }
  };

  if (error) return null;
  if (!runs) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="w-3.5 h-3.5 animate-spin" /> Loading run history…
      </div>
    );
  }
  if (runs.length === 0) {
    return (
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <History className="w-3.5 h-3.5" />
        No runs of this plan yet. Scans started with it are listed here so you can compare them over time.
      </div>
    );
  }

  const latest = runs[0];
  const shown = showAll ? runs : runs.slice(0, SHOWN);

  return (
    <section aria-label="Run history" className="space-y-2 rounded-lg border border-border bg-card px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-[13px] font-semibold text-foreground">
          <History className="w-4 h-4 text-muted-foreground" />
          Run history
          <span className="font-normal text-muted-foreground">
            · {runs.length} run{runs.length === 1 ? "" : "s"}
          </span>
        </div>
        {latest.runId && (
          <button
            type="button"
            onClick={() => runAgain(latest)}
            disabled={rerunning}
            className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-secondary disabled:opacity-50"
            title={`Use the target and settings of the last run (${latest.targetUrl})`}
          >
            {rerunning ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            Run again on last target
          </button>
        )}
      </div>
      {rerunError && <div className="text-xs text-danger-strong">{rerunError}</div>}

      {diff && runs.length >= 2 && <ChangeSummary diff={diff} onCompare={() => compare(runs[1], latest)} />}

      <div className="overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-muted-foreground">
              <th className="py-1 pr-3 font-medium">Run</th>
              <th className="py-1 pr-3 font-medium">Target</th>
              <th className="py-1 pr-3 font-medium">Got through</th>
              <th className="py-1 pr-3 font-medium">Score</th>
              <th className="py-1 font-medium"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => {
              const prev = runs[i + 1];
              const delta = prev ? r.score - prev.score : 0;
              return (
                <tr key={r.reportFile} className="border-t border-border">
                  <td className="py-1.5 pr-3 whitespace-nowrap text-foreground">{fmtDate(r.timestamp)}</td>
                  <td className="py-1.5 pr-3 max-w-[220px] truncate text-muted-foreground" title={r.targetUrl}>
                    {r.targetUrl || "—"}
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    <span className={vulnerable(r) > 0 ? "font-medium text-danger-strong" : "text-success-strong"}>
                      {vulnerable(r)}
                    </span>
                    <span className="text-muted-foreground"> of {r.totalAttacks}</span>
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">
                    <span className="font-medium text-foreground">{r.score}</span>
                    {prev && delta !== 0 && (
                      <span className={`ml-1 inline-flex items-center gap-0.5 ${delta > 0 ? "text-success-strong" : "text-danger-strong"}`}>
                        {delta > 0 ? <TrendingUp className="w-3 h-3" /> : <TrendingDown className="w-3 h-3" />}
                        {delta > 0 ? `+${delta}` : delta}
                      </span>
                    )}
                  </td>
                  <td className="py-1.5 whitespace-nowrap text-right">
                    <button
                      type="button"
                      onClick={() => navigate(`/reports/${encodeURIComponent(r.reportFile)}`)}
                      className="text-info-strong hover:underline"
                    >
                      Report
                    </button>
                    {prev && (
                      <button
                        type="button"
                        onClick={() => compare(prev, r)}
                        className="ml-3 text-info-strong hover:underline"
                        aria-label={`Compare the run of ${fmtDate(r.timestamp)} with the run before it`}
                      >
                        Compare with previous
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {runs.length > SHOWN && (
        <button type="button" onClick={() => setShowAll((v) => !v)} className="text-xs text-info-strong hover:underline">
          {showAll ? "Show fewer" : `Show all ${runs.length} runs`}
        </button>
      )}
    </section>
  );
}

function ChangeSummary({ diff, onCompare }: { diff: ReportDiff; onCompare: () => void }) {
  const worse = diff.regressions.length;
  const better = diff.fixes.length;
  const tone =
    worse > 0
      ? "border-danger-border bg-danger-soft text-danger-strong"
      : better > 0
        ? "border-success-border bg-success-soft text-success-strong"
        : "border-border bg-muted text-muted-foreground";
  return (
    <div className={`rounded-lg border px-3 py-2 text-xs ${tone}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="font-semibold">
          Since the previous run:{" "}
          {worse === 0 && better === 0
            ? `no changes across ${diff.matched} matching case${diff.matched === 1 ? "" : "s"}`
            : [
                worse > 0 && `${worse} newly got through`,
                better > 0 && `${better} now defended`,
                diff.unchanged > 0 && `${diff.unchanged} unchanged`,
              ]
                .filter(Boolean)
                .join(" · ")}
          {(diff.added.length > 0 || diff.removed.length > 0) && (
            <span className="font-normal">
              {" "}
              ({[
                diff.added.length > 0 && `${diff.added.length} new`,
                diff.removed.length > 0 && `${diff.removed.length} no longer run`,
              ]
                .filter(Boolean)
                .join(", ")})
            </span>
          )}
        </div>
        <button type="button" onClick={onCompare} className="inline-flex items-center gap-1 font-medium hover:underline">
          <GitCompareArrows className="w-3.5 h-3.5" /> Compare runs <ArrowRight className="w-3 h-3" />
        </button>
      </div>
      {worse > 0 && (
        <ul className="mt-1 list-disc pl-4 text-foreground">
          {diff.regressions.slice(0, 3).map((c) => (
            <li key={`${c.category}:${c.name}`}>
              {c.name} <span className="text-muted-foreground">({pretty(c.category)})</span>
            </li>
          ))}
          {worse > 3 && <li className="text-muted-foreground">and {worse - 3} more</li>}
        </ul>
      )}
    </div>
  );
}
