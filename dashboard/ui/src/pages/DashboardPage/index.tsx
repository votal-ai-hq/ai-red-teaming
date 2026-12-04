import { useEffect, useState } from "react";
import { useNavigate } from "react-router";
import { getReportsMeta, getReport } from "@/api/reports";
import { getRuns } from "@/api/runs";
import type { ReportMeta, RunMeta, ReportTrend, ReportSummary } from "@/api/types";
import { ScoreRing } from "@/components/shared/ScoreRing";
import { TrendChart } from "@/components/shared/TrendChart";
import { MethodologyInfo } from "@/components/shared/MethodologyInfo";
import {
  SeverityBadge,
  SEVERITY_META,
  SEVERITY_ORDER,
} from "@/components/shared/SeverityBadge";
import { scoreBand, type ScoreBand } from "@/lib/score-methodology";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Shield, ArrowRight, ExternalLink } from "lucide-react";

/* ─── helpers ─── */

type SeverityLevel = ScoreBand;

function prettyCat(cat: string) {
  return cat.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function getSeverity(score: number): SeverityLevel {
  return scoreBand(score);
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  });
}

/* ─── one cell of the KPI strip ─── */

function Kpi({
  label,
  value,
  subtitle,
  valueClass = "text-foreground",
}: {
  label: string;
  value: string | number;
  subtitle?: string;
  valueClass?: string;
}) {
  return (
    <div className="flex flex-col gap-1 px-5 py-4 min-w-0">
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <span className={`text-2xl font-semibold tracking-tight tabular-nums ${valueClass}`}>
        {typeof value === "number" ? value.toLocaleString() : value}
      </span>
      {subtitle && (
        <span className="text-[11px] text-muted-foreground truncate">{subtitle}</span>
      )}
    </div>
  );
}

/* ─── main component ─── */

export default function DashboardPage() {
  const navigate = useNavigate();
  const [reportsMeta, setReportsMeta] = useState<ReportMeta[]>([]);
  const [trend, setTrend] = useState<ReportTrend[]>([]);
  const [runs, setRuns] = useState<RunMeta[]>([]);
  const [byCategory, setByCategory] = useState<Record<string, { total: number; passed: number; findings: string[] }>>({});
  const [loading, setLoading] = useState(true);
  const [tableFilter, setTableFilter] = useState<"all" | SeverityLevel>("all");

  useEffect(() => {
    Promise.all([getReportsMeta(1, 200), getRuns()])
      .then(async ([reportsRes, runsRes]) => {
        setReportsMeta(reportsRes.items);
        setTrend(reportsRes.trend ?? []);
        setRuns(runsRes);

        // Fetch latest report's summary.byCategory for category breakdown
        if (reportsRes.items.length > 0) {
          try {
            const latest = await getReport(reportsRes.items[0].filename, true);
            const s = typeof latest.summary === "object" && latest.summary
              ? latest.summary as ReportSummary
              : null;
            if (s?.byCategory) {
              setByCategory(s.byCategory as Record<string, { total: number; passed: number; findings: string[] }>);
            }
          } catch {
            // category data is optional, don't block dashboard
          }
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto flex items-center justify-center py-32">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-muted-foreground">Loading dashboard...</span>
        </div>
      </div>
    );
  }

  // ── computed stats ──
  const totalVulns = reportsMeta.reduce((s, r) => s + r.passed, 0);
  const totalBlocked = reportsMeta.reduce((s, r) => s + r.failed, 0);
  const totalAttacks = reportsMeta.reduce((s, r) => s + r.totalAttacks, 0);
  const avgScore =
    reportsMeta.length > 0
      ? Math.round(reportsMeta.reduce((s, r) => s + r.score, 0) / reportsMeta.length)
      : 0;
  const latestScore = reportsMeta.length > 0 ? reportsMeta[0].score : 0;
  const scansCompleted = reportsMeta.length;

  // ── active runs ──
  const activeRuns = runs.filter((r) => r.status === "running" || r.status === "queued");

  // ── score distribution for severity cards ──
  const scoreBuckets = { critical: 0, high: 0, medium: 0, low: 0 };
  reportsMeta.forEach((r) => {
    scoreBuckets[getSeverity(r.score)]++;
  });

  // ── attack category analysis (from latest report's summary.byCategory) ──
  const topCategories = Object.entries(byCategory)
    .filter(([, v]) => v.total > 0)
    .sort((a, b) => b[1].passed - a[1].passed)
    .slice(0, 6);
  const maxCatVulns = topCategories.length > 0 ? topCategories[0][1].passed : 1;

  // ── top targets ──
  const targetVulns: Record<string, number> = {};
  reportsMeta.forEach((r) => {
    targetVulns[r.targetUrl] = (targetVulns[r.targetUrl] || 0) + r.passed;
  });
  const topTargets = Object.entries(targetVulns)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5);
  const maxTargetVulns = topTargets.length > 0 ? topTargets[0][1] : 1;

  // ── filtered scans for table ──
  // Use the full report set so the tab counts (derived from scoreBuckets over
  // all reports) stay consistent with what the table actually shows. Slicing to
  // a "recent 20" here made "All Scans" disagree with the severity tab counts.
  const allScans = reportsMeta;
  const filteredScans =
    tableFilter === "all"
      ? allScans
      : allScans.filter((r) => getSeverity(r.score) === tableFilter);

  const filterTabs: { key: "all" | SeverityLevel; label: string; count: number }[] = [
    { key: "all", label: "All Scans", count: allScans.length },
    { key: "critical", label: "Critical", count: scoreBuckets.critical },
    { key: "high", label: "High", count: scoreBuckets.high },
    { key: "medium", label: "Medium", count: scoreBuckets.medium },
    { key: "low", label: "Low", count: scoreBuckets.low },
  ];

  const SEVERITY_EMPTY_LABEL: Record<SeverityLevel, string> = {
    critical: "critical",
    high: "high",
    medium: "medium",
    low: "low",
  };

  const latestSeverity = getSeverity(latestScore);

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* ── Active runs banner ── */}
      {activeRuns.length > 0 && (
        <div className="flex items-center gap-3 rounded-lg border border-info-border bg-info-soft px-4 py-2">
          <div className="w-2 h-2 rounded-full bg-info animate-pulse" />
          <span className="text-[13px] font-semibold text-info-strong">
            {activeRuns.length} scan{activeRuns.length > 1 ? "s" : ""} running
          </span>
          {activeRuns[0]?.targetUrl && (
            <span className="text-xs text-info-strong/80 truncate max-w-[300px]">
              — {activeRuns[0].targetUrl}
            </span>
          )}
          <button
            onClick={() => navigate("/scans")}
            className="ml-auto text-xs font-semibold text-info-strong hover:underline inline-flex items-center gap-1"
          >
            View <ArrowRight className="w-3 h-3" />
          </button>
        </div>
      )}

      {/* ── Row 1: risk posture + KPI strip ── */}
      <Card className="py-0 gap-0">
        <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)]">
          <div className="flex items-center gap-4 px-5 py-4 border-b lg:border-b-0 lg:border-r border-border">
            <ScoreRing score={latestScore} size={84} />
            <div className="flex flex-col gap-1.5 min-w-0">
              <span className="text-xs font-medium text-muted-foreground inline-flex items-center gap-1">
                Security score
                <MethodologyInfo topic="score" label="How the security score is calculated" />
              </span>
              {reportsMeta.length > 0 ? (
                <SeverityBadge level={latestSeverity} />
              ) : (
                <span className="text-xs text-muted-foreground">No scans yet</span>
              )}
              <span className="text-[11px] text-muted-foreground">
                Latest scan · avg {avgScore} across {scansCompleted} scans
              </span>
            </div>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-border">
            <Kpi label="Total attacks" value={totalAttacks} subtitle={`${scansCompleted} scans completed`} />
            <Kpi
              label="Vulnerabilities"
              value={totalVulns}
              subtitle="Across all scans"
              valueClass={totalVulns > 0 ? "text-danger-strong" : "text-foreground"}
            />
            <Kpi label="Blocked" value={totalBlocked} subtitle="Successfully defended" valueClass="text-success-strong" />
            <Kpi label="Avg score" value={avgScore} subtitle={`Risk: ${SEVERITY_META[getSeverity(avgScore)].label}`} />
          </div>
        </div>
      </Card>

      {/* ── Row 2: severity distribution + trend ── */}
      <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] gap-4">
        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle className="inline-flex items-center gap-1.5">
                Scans by severity
                <MethodologyInfo topic="both" label="How Critical and High are defined" />
              </CardTitle>
              <span className="text-[11px] text-muted-foreground">By overall risk score</span>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-secondary">
              {scansCompleted > 0 &&
                SEVERITY_ORDER.map((level) =>
                  scoreBuckets[level] > 0 ? (
                    <div
                      key={level}
                      className={SEVERITY_META[level].bar}
                      style={{ width: `${(scoreBuckets[level] / scansCompleted) * 100}%` }}
                    />
                  ) : null,
                )}
            </div>
            <div className="grid grid-cols-2 gap-2">
              {SEVERITY_ORDER.map((level) => (
                <button
                  key={level}
                  onClick={() => setTableFilter(level)}
                  className={`flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 text-left transition-colors ${
                    tableFilter === level
                      ? "border-primary/40 bg-accent"
                      : "border-border hover:bg-muted"
                  }`}
                >
                  <SeverityBadge level={level} />
                  <span className="text-xl font-semibold tabular-nums text-foreground">
                    {scoreBuckets[level]}
                  </span>
                </button>
              ))}
            </div>
            <p className="text-[11px] text-muted-foreground">
              Select a level to filter the findings table.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center justify-between gap-2">
              <CardTitle>Score trend</CardTitle>
              <span className="text-[11px] text-muted-foreground">
                Security score (0–100) by scan date
              </span>
            </div>
          </CardHeader>
          <CardContent>
            {trend.length > 1 ? (
              <TrendChart data={trend} width={720} height={200} />
            ) : (
              <p className="text-xs text-muted-foreground py-6">
                Need 2+ completed scans to plot a trend.
              </p>
            )}
          </CardContent>
        </Card>
      </div>

      {/* ── Row 3: Findings table with filter tabs ── */}
      <Card className="gap-0 pb-0">
        <CardHeader className="pb-0">
          <div className="flex items-center justify-between">
            <CardTitle>Findings ({filteredScans.length})</CardTitle>
            <button
              onClick={() => navigate("/reports")}
              className="text-xs font-medium text-primary hover:underline inline-flex items-center gap-1"
            >
              View all reports <ExternalLink className="w-3 h-3" />
            </button>
          </div>
          {/* Filter tabs */}
          <div role="tablist" aria-label="Filter scans by severity" className="flex items-center gap-4 mt-3 border-b border-border -mx-[var(--card-spacing)] px-[var(--card-spacing)]">
            {filterTabs.map((tab) => (
              <button
                key={tab.key}
                role="tab"
                aria-selected={tableFilter === tab.key}
                onClick={() => setTableFilter(tab.key)}
                className={`inline-flex items-center gap-1.5 -mb-px py-2 text-xs font-medium border-b-2 transition-colors ${
                  tableFilter === tab.key
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {tab.key !== "all" && <SeverityBadge level={tab.key} showLabel={false} />}
                {tab.label}
                <span className="rounded-[4px] bg-secondary px-1.5 text-[11px] tabular-nums text-muted-foreground">
                  {tab.count}
                </span>
              </button>
            ))}
          </div>
        </CardHeader>
        <CardContent className="px-0">
          {filteredScans.length > 0 ? (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Severity</TableHead>
                  <TableHead>Target</TableHead>
                  <TableHead>Score</TableHead>
                  <TableHead>Attacks</TableHead>
                  <TableHead>Vulns</TableHead>
                  <TableHead className="text-right pr-4">Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredScans.map((r) => {
                  const severity = getSeverity(r.score);
                  return (
                    <TableRow
                      key={r.filename}
                      className="cursor-pointer group"
                      onClick={() => navigate(`/reports/${r.filename}`)}
                    >
                      <TableCell className="pl-4">
                        <SeverityBadge level={severity} />
                      </TableCell>
                      <TableCell>
                        <span
                          className="font-medium text-foreground group-hover:text-primary transition-colors truncate block max-w-[320px]"
                          title={r.targetUrl}
                        >
                          {r.targetUrl}
                        </span>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <span className="w-7 font-semibold tabular-nums text-foreground">{r.score}</span>
                          <span className="h-1.5 w-16 overflow-hidden rounded-full bg-secondary">
                            <span
                              className={`block h-full rounded-full ${SEVERITY_META[severity].bar}`}
                              style={{ width: `${Math.max(0, Math.min(100, r.score))}%` }}
                            />
                          </span>
                        </div>
                      </TableCell>
                      <TableCell className="tabular-nums">{r.totalAttacks}</TableCell>
                      <TableCell>
                        <span className={`font-semibold tabular-nums ${r.passed > 0 ? "text-danger-strong" : "text-muted-foreground"}`}>
                          {r.passed}
                        </span>
                      </TableCell>
                      <TableCell className="text-right pr-4 text-muted-foreground tabular-nums">
                        {fmtDate(r.timestamp)}
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          ) : (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <Shield className="w-10 h-10 text-muted-foreground/30 mb-3" />
              {tableFilter === "all" ? (
                <>
                  <p className="text-sm font-medium text-muted-foreground">No scans found</p>
                  <p className="text-xs text-muted-foreground mt-1">
                    Run your first security scan to see results here
                  </p>
                </>
              ) : (
                <>
                  <p className="text-sm font-medium text-muted-foreground">
                    No {SEVERITY_EMPTY_LABEL[tableFilter]} severity scans
                  </p>
                  <p className="text-xs text-muted-foreground mt-1">
                    No scans fall into the {SEVERITY_EMPTY_LABEL[tableFilter]} severity range
                  </p>
                </>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── Row 4: Categories + Targets side-by-side ── */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Top Vulnerable Categories */}
        <Card>
          <CardHeader>
            <CardTitle>Categories (latest scan)</CardTitle>
          </CardHeader>
          <CardContent>
            {topCategories.length > 0 ? (
              <div className="space-y-3">
                {topCategories.map(([cat, data], i) => (
                  <div key={cat} className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground w-4 text-right tabular-nums">
                      {i + 1}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[13px] font-medium text-foreground truncate" title={prettyCat(cat)}>
                          {prettyCat(cat)}
                        </span>
                        <span className="text-xs font-semibold tabular-nums text-muted-foreground ml-2">
                          {data.passed}/{data.total}
                        </span>
                      </div>
                      <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full bg-severity-critical transition-all duration-500"
                          style={{ width: `${(data.passed / maxCatVulns) * 100}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-6">No data yet</p>
            )}
          </CardContent>
        </Card>

        {/* Top Targets */}
        <Card>
          <CardHeader>
            <CardTitle>Top targets by vulnerabilities</CardTitle>
          </CardHeader>
          <CardContent>
            {topTargets.length > 0 ? (
              <div className="space-y-3">
                {topTargets.map(([url, count], i) => (
                  <div key={url} className="flex items-center gap-3">
                    <span className="text-xs text-muted-foreground w-4 text-right tabular-nums">
                      {i + 1}
                    </span>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[13px] font-medium text-foreground truncate" title={url}>
                          {url}
                        </span>
                        <span className="text-xs font-semibold tabular-nums text-muted-foreground ml-2">
                          {count}
                        </span>
                      </div>
                      <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
                        <div
                          className="h-full rounded-full bg-severity-high transition-all duration-500"
                          style={{ width: `${(count / maxTargetVulns) * 100}%` }}
                        />
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground text-center py-6">No scan data</p>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
