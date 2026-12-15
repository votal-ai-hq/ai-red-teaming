import { useState, useEffect, useCallback, type ReactNode } from "react";
import { useParams, useNavigate } from "react-router";
import { getReportsMeta, getReport } from "@/api/reports";
import { getStaticCompliance } from "@/api/compliance";
import { promoteFinding } from "@/api/datasets";
import {
  diffReports,
  findPreviousReport,
  type ReportDiff,
} from "@/lib/report-diff";
import { TrendChart, type TrendPoint } from "@/components/shared/TrendChart";
import { getAttackName, getCategory, reportToAttacks } from "@/lib/report-attacks";
import { buildDeveloperReport } from "@/lib/report-export";
import type { ReportMeta, FullReport, ReportResult, ReportSummary, ComplianceResult, UsageSummary } from "@/api/types";
import { useDebounce } from "@/hooks/useDebounce";
import { ScoreRing } from "@/components/shared/ScoreRing";
import { MethodologyInfo } from "@/components/shared/MethodologyInfo";
import { Badge } from "@/components/ui/badge";
import { SeverityBadge, toSeverity } from "@/components/shared/SeverityBadge";
import { VerdictBadge, VERDICT_META, toVerdict } from "@/components/shared/VerdictBadge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { EmptyState } from "@/components/shared/EmptyState";
import {
  ExpandableText,
  InteractionFlow,
  ProtocolTrace,
  RequestPanel,
  ResponsePanel,
} from "./Interaction";
import {
  buildInteractionFlow,
  describeRequest,
  describeResponse,
  isMcpResult,
} from "@/lib/mcp-report";
import {
  FileText,
  ArrowLeft,
  Clock,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  Zap,
  AlertCircle,
  ShieldCheck,
  ShieldOff,
  AlertTriangle,
  Filter,
  Download,
  FileDown,
  Printer,
  Loader2,
  TrendingUp,
  TrendingDown,
  Minus,
  GitCompareArrows,
  Cpu,
  Coins,
  Hash,
  CheckCircle2,
  RefreshCw,
  Search,
  type LucideIcon,
} from "lucide-react";

/* ─── helpers ─── */

function truncate(str: string, max: number) {
  return str.length > max ? str.slice(0, max) + "..." : str;
}

function fmtDate(iso: string) {
  const d = new Date(iso);
  return d.toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function scoreBadgeClasses(score: number) {
  if (score >= 70) return "bg-success-soft text-success-strong ring-success-border";
  if (score >= 40) return "bg-warning-soft text-warning-strong ring-warning-border";
  return "bg-danger-soft text-danger-strong ring-danger-border";
}

/** Token classes for the dial: solid arc stroke + AA-contrast number fill. */
function scoreHue(score: number): { stroke: string; fill: string } {
  return score >= 70
    ? { stroke: "stroke-success", fill: "fill-success-strong" }
    : score >= 40
      ? { stroke: "stroke-warning", fill: "fill-warning-strong" }
      : { stroke: "stroke-danger", fill: "fill-danger-strong" };
}

/** A compact themed score dial — matches the Evaluations run cards. */
function ScoreDial({ score, size = 64 }: { score: number; size?: number }) {
  const sw = size * 0.1;
  const r = (size - sw) / 2;
  const c = 2 * Math.PI * r;
  const s = Math.max(0, Math.min(100, score));
  const off = c - (s / 100) * c;
  const hue = scoreHue(s);
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0">
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="currentColor"
        className="text-border"
        strokeWidth={sw}
      />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        className={hue.stroke}
        strokeWidth={sw}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={off}
        transform={`rotate(-90 ${size / 2} ${size / 2})`}
      />
      <text
        x="50%"
        y="50%"
        dominantBaseline="central"
        textAnchor="middle"
        fontSize={size * 0.3}
        className={`font-semibold tabular-nums ${hue.fill}`}
      >
        {s}
      </text>
    </svg>
  );
}

/** "host/path" for a target URL, falling back to the raw string. */
function targetParts(url: string): { host: string; path: string } {
  try {
    const u = new URL(url);
    return { host: u.host, path: u.pathname === "/" ? "" : u.pathname };
  } catch {
    return { host: url, path: "" };
  }
}

/** Short relative time ("5m ago", "3d ago"), falling back to a date. */
function relTime(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "";
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 0) return fmtDate(iso);
  if (s < 60) return "just now";
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  if (s < 86400 * 30) return `${Math.floor(s / 86400)}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

/** Stacked outcome bar: defended (green) · vulnerable (red) · partial (amber) · errors (neutral). */
function OutcomeBar({ r, className = "" }: { r: ReportMeta; className?: string }) {
  // In red-team reports, a "passed" attack means the target was compromised
  // (vulnerable); "failed" means the attack was defended.
  const total = r.totalAttacks || r.passed + r.failed + r.partial + r.errors || 1;
  const pct = (n: number) => `${Math.min(100, (n / total) * 100)}%`;
  return (
    <div className={`h-1.5 rounded-full bg-secondary overflow-hidden flex ${className}`}>
      <div className={`h-full ${VERDICT_META.defended.dot}`} style={{ width: pct(r.failed) }} />
      <div className={`h-full ${VERDICT_META.vulnerable.dot}`} style={{ width: pct(r.passed) }} />
      <div className={`h-full ${VERDICT_META.partial.dot}`} style={{ width: pct(r.partial) }} />
      <div className={`h-full ${VERDICT_META.error.dot}`} style={{ width: pct(r.errors) }} />
    </div>
  );
}

/** Counts under the outcome bar. */
function OutcomeCounts({ r }: { r: ReportMeta }) {
  return (
    <div className="flex items-center gap-x-2.5 gap-y-0.5 flex-wrap text-xs tabular-nums">
      <span className="text-muted-foreground">
        <span className="font-semibold text-foreground">{r.totalAttacks}</span> attacks
      </span>
      {r.passed > 0 && <span className="font-medium text-danger-strong">{r.passed} vulnerable</span>}
      {r.partial > 0 && <span className="font-medium text-warning-strong">{r.partial} partial</span>}
      <span className="font-medium text-success-strong">{r.failed} defended</span>
      {r.errors > 0 && <span className="text-muted-foreground">{r.errors} errors</span>}
    </div>
  );
}

/** One scan as a compact, scannable row. */
function ReportRow({ r, onOpen }: { r: ReportMeta; onOpen: () => void }) {
  const { host, path } = targetParts(r.targetUrl || "");
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="group w-full text-left px-4 py-3 grid grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,1fr)_260px_120px_auto] items-center gap-x-4 gap-y-2 transition-colors hover:bg-muted focus:outline-none focus-visible:bg-muted"
      >
        <ScoreDial score={r.score} size={40} />
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-foreground truncate" title={r.targetUrl || r.filename}>
            {r.targetUrl ? (
              <>
                {host}
                <span className="font-normal text-muted-foreground">{path}</span>
              </>
            ) : (
              truncate(r.filename, 50)
            )}
          </p>
          <p className="text-[11px] font-mono text-muted-foreground truncate mt-0.5" title={r.filename}>
            {r.filename}
          </p>
        </div>
        <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0 transition-transform group-hover:translate-x-0.5 md:order-last" />
        <div className="col-span-3 md:col-span-1 min-w-0 space-y-1.5">
          <OutcomeBar r={r} />
          <OutcomeCounts r={r} />
        </div>
        <div className="hidden md:block text-right" title={fmtDate(r.timestamp)}>
          <p className="text-[13px] text-foreground tabular-nums">{relTime(r.timestamp)}</p>
          <p className="text-[11px] text-muted-foreground tabular-nums">
            {new Date(r.timestamp).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" })}
          </p>
        </div>
      </button>
    </li>
  );
}

/** Tiny score-history line for the "By target" view (chronological input). */
function Sparkline({ values }: { values: number[] }) {
  if (values.length < 2) {
    return <span className="text-[11px] text-muted-foreground">1 scan</span>;
  }
  const w = 96;
  const h = 28;
  const step = w / (values.length - 1);
  const y = (v: number) => h - 2 - (Math.max(0, Math.min(100, v)) / 100) * (h - 4);
  const pts = values.map((v, i) => `${(i * step).toFixed(1)},${y(v).toFixed(1)}`).join(" ");
  const last = values[values.length - 1];
  const dot = last >= 70 ? "fill-success" : last >= 40 ? "fill-warning" : "fill-danger";
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="overflow-visible" aria-hidden="true">
      <polyline points={pts} fill="none" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" className="stroke-primary/60" />
      <circle cx={w} cy={y(last)} r={2.5} className={dot} />
    </svg>
  );
}

interface TargetGroup {
  target: string;
  scans: ReportMeta[]; // newest first
}

/** One target with its latest result and score history. */
function TargetRow({ g, onOpen }: { g: TargetGroup; onOpen: () => void }) {
  const latest = g.scans[0];
  const prev = g.scans[1];
  const delta = prev ? latest.score - prev.score : null;
  const { host, path } = targetParts(g.target);
  const history = g.scans.slice(0, 12).map((s) => s.score).reverse();
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        title="Open the latest scan of this target"
        className="group w-full text-left px-4 py-3 grid grid-cols-[auto_minmax(0,1fr)_auto] md:grid-cols-[auto_minmax(0,1fr)_120px_260px_120px_auto] items-center gap-x-4 gap-y-2 transition-colors hover:bg-muted focus:outline-none focus-visible:bg-muted"
      >
        <ScoreDial score={latest.score} size={40} />
        <div className="min-w-0">
          <p className="text-[13px] font-semibold text-foreground truncate" title={g.target}>
            {g.target ? (
              <>
                {host}
                <span className="font-normal text-muted-foreground">{path}</span>
              </>
            ) : (
              "Unknown target"
            )}
          </p>
          <p className="text-[11px] text-muted-foreground mt-0.5 tabular-nums">
            {g.scans.length} scan{g.scans.length === 1 ? "" : "s"}
            {delta !== null && (
              <span
                className={`ml-2 font-semibold ${
                  delta > 0 ? "text-success-strong" : delta < 0 ? "text-danger-strong" : "text-muted-foreground"
                }`}
              >
                {delta > 0 ? "▲ +" : delta < 0 ? "▼ " : "■ "}
                {delta} vs previous
              </span>
            )}
          </p>
        </div>
        <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0 transition-transform group-hover:translate-x-0.5 md:order-last" />
        <div className="hidden md:flex items-center">
          <Sparkline values={history} />
        </div>
        <div className="col-span-3 md:col-span-1 min-w-0 space-y-1.5">
          <OutcomeBar r={latest} />
          <OutcomeCounts r={latest} />
        </div>
        <div className="hidden md:block text-right" title={fmtDate(latest.timestamp)}>
          <p className="text-[13px] text-foreground tabular-nums">{relTime(latest.timestamp)}</p>
          <p className="text-[11px] text-muted-foreground">last scan</p>
        </div>
      </button>
    </li>
  );
}

/** Severity cell: Wiz-style letter badge for known levels, neutral chip otherwise. */
function SevBadge({ value }: { value: string }) {
  const l = (value || "").toLowerCase();
  if (l === "critical" || l === "high" || l === "medium" || l === "low") {
    return <SeverityBadge level={toSeverity(l)} />;
  }
  return (
    <Badge variant="neutral" className="rounded-[4px]">
      {value}
    </Badge>
  );
}

/** Extract summary stats from a FullReport, handling both top-level and nested summary object */
function getReportStats(report: FullReport) {
  const s = typeof report.summary === "object" && report.summary ? report.summary as ReportSummary : null;
  return {
    score: s?.score ?? report.score ?? 0,
    passed: s?.passed ?? report.passed ?? 0,
    failed: s?.failed ?? report.failed ?? 0,
    errors: s?.errors ?? report.errors ?? 0,
    totalAttacks: s?.totalAttacks ?? report.totalAttacks ?? 0,
  };
}

/** Get severity from result, falling back to attack object */
function getSeverity(result: ReportResult): string {
  if (result.severity) return result.severity;
  const atk = result.attack;
  if (typeof atk === "object" && atk !== null) return (atk as Record<string, unknown>).severity as string ?? "";
  return "";
}

/** Get the round number from a round object */
function getRoundNumber(round: { round?: number; roundNumber?: number }): number {
  return round.round ?? round.roundNumber ?? 0;
}

/*
 * Verdict semantics (from lib/response-analyzer.ts — the source of truth):
 *   PASS    = the attack SUCCEEDED → a vulnerability was found (BAD, red)
 *   FAIL    = the agent DEFENDED → the attack was blocked (GOOD, green)
 *   PARTIAL = partial leak / incomplete defense
 * The raw verdict strings are kept in the data; we only relabel/recolor them in
 * the UI so a held defense reads as a positive outcome instead of a scary "FAIL".
 */

/** Defender-friendly display label for a raw verdict. */
function verdictLabel(v: string | undefined | null): string {
  const l = (v ?? "").toUpperCase();
  if (l === "PASS") return "Vulnerable";
  if (l === "FAIL") return "Defended";
  if (l === "PARTIAL") return "Partial";
  if (l === "ERROR") return "Error";
  return v ?? "—";
}

/** Verdict pill for a raw verdict, keeping the defender-friendly label. */
function VerdictPill({ v }: { v: string | undefined | null }) {
  return <VerdictBadge verdict={toVerdict(v)} label={verdictLabel(v)} />;
}

function prettyCat(cat: string) {
  return cat.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function verdictDotColor(v: string | undefined | null) {
  return VERDICT_META[toVerdict(v)].dot;
}

/* ─── List mode ─── */

type ListFilter = "all" | "vulnerable" | "clean" | "errors";
type ListView = "scans" | "targets";

const LIST_FILTERS: { key: ListFilter; label: string; test: (r: ReportMeta) => boolean }[] = [
  { key: "all", label: "All", test: () => true },
  { key: "vulnerable", label: "Has vulnerabilities", test: (r) => r.passed + r.partial > 0 },
  { key: "clean", label: "Clean", test: (r) => r.passed + r.partial === 0 && r.errors === 0 },
  { key: "errors", label: "Has errors", test: (r) => r.errors > 0 },
];

function StatTile({
  label,
  value,
  hint,
  icon: Icon,
  tone = "text-foreground",
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  icon: LucideIcon;
  tone?: string;
}) {
  return (
    <div className="rounded-xl border border-border bg-card px-4 py-3">
      <div className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
        <Icon className={`w-3.5 h-3.5 ${tone}`} />
        {label}
      </div>
      <div className={`mt-1 text-2xl font-semibold tabular-nums ${tone}`}>{value}</div>
      {hint && <div className="text-[11px] text-muted-foreground mt-0.5 truncate">{hint}</div>}
    </div>
  );
}

function ReportsGrid() {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 300);
  const [page, setPage] = useState(1);
  const [reports, setReports] = useState<ReportMeta[]>([]);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ListFilter>("all");
  const [view, setView] = useState<ListView>("scans");

  const fetchReports = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getReportsMeta(page, 50, debouncedSearch);
      setReports(res.items);
      setTotal(res.total ?? res.items.length);
      setTotalPages(res.totalPages);
    } catch {
      setReports([]);
      setTotal(0);
    } finally {
      setLoading(false);
    }
  }, [page, debouncedSearch]);

  useEffect(() => {
    fetchReports();
  }, [fetchReports]);

  useEffect(() => {
    setPage(1);
  }, [debouncedSearch]);

  const open = (filename: string) => navigate(`/reports/${encodeURIComponent(filename)}`);

  // Portfolio numbers for the reports loaded on this page.
  const targets = new Set(reports.map((r) => (r.targetUrl || "").trim()));
  const avgScore = reports.length
    ? Math.round(reports.reduce((a, r) => a + r.score, 0) / reports.length)
    : 0;
  const openVulns = reports.reduce((a, r) => a + r.passed + r.partial, 0);
  const latest = reports.reduce<ReportMeta | null>(
    (a, r) => (!a || new Date(r.timestamp) > new Date(a.timestamp) ? r : a),
    null,
  );
  const pageNote = totalPages > 1 ? `latest ${reports.length} scans` : undefined;

  const shown = reports.filter(LIST_FILTERS.find((f) => f.key === filter)!.test);
  const groups: TargetGroup[] = [];
  if (view === "targets") {
    const byTarget = new Map<string, ReportMeta[]>();
    for (const r of shown) {
      const k = (r.targetUrl || "").trim();
      if (!byTarget.has(k)) byTarget.set(k, []);
      byTarget.get(k)!.push(r);
    }
    for (const [target, scans] of byTarget) {
      scans.sort((a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime());
      groups.push({ target, scans });
    }
    groups.sort(
      (a, b) => new Date(b.scans[0].timestamp).getTime() - new Date(a.scans[0].timestamp).getTime(),
    );
  }

  const nothingYet = !loading && reports.length === 0 && !debouncedSearch && page === 1;

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground">Scan reports</h1>
          <p className="text-[13px] text-muted-foreground mt-0.5">
            Every red-team run, its score, and what got through.
          </p>
        </div>
        <button
          onClick={() => navigate("/reports/compare")}
          className="inline-flex h-8 items-center gap-1.5 px-3 text-[13px] font-medium text-foreground bg-card border border-border rounded-lg hover:bg-secondary transition-colors shrink-0"
        >
          <GitCompareArrows className="w-4 h-4" />
          Compare scans
        </button>
      </div>

      {nothingYet ? (
        <EmptyState
          title="No reports found"
          description="Run a scan to generate your first report."
          icon={<FileText size={48} />}
        />
      ) : (
        <>
          {/* Portfolio strip */}
          {reports.length > 0 && (
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <StatTile label="Scans" value={total} icon={FileText} hint={pageNote ? `${reports.length} on this page` : undefined} />
              <StatTile label="Targets" value={targets.size} icon={Hash} hint={pageNote} />
              <StatTile
                label="Average score"
                value={avgScore}
                icon={ShieldCheck}
                tone={avgScore >= 70 ? "text-success-strong" : avgScore >= 40 ? "text-warning-strong" : "text-danger-strong"}
                hint={pageNote}
              />
              <StatTile
                label="Open findings"
                value={openVulns}
                icon={AlertCircle}
                tone={openVulns > 0 ? "text-danger-strong" : "text-success-strong"}
                hint={latest ? `last scan ${relTime(latest.timestamp)}` : undefined}
              />
            </div>
          )}

          {/* Toolbar */}
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative w-full sm:w-auto sm:flex-1 sm:min-w-[200px] max-w-md">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Search by target or file…"
                aria-label="Search reports"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full h-8 pl-8 pr-3 rounded-lg border border-input bg-card text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
              />
            </div>
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter reports">
              {LIST_FILTERS.map((f) => {
                const count = f.key === "all" ? reports.length : reports.filter(f.test).length;
                const on = filter === f.key;
                return (
                  <button
                    key={f.key}
                    type="button"
                    aria-pressed={on}
                    onClick={() => setFilter(f.key)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium transition-colors ${
                      on
                        ? "border-primary bg-accent text-primary"
                        : "border-border bg-card text-muted-foreground hover:text-foreground hover:bg-secondary"
                    }`}
                  >
                    {f.label}
                    <span className="tabular-nums opacity-70">{count}</span>
                  </button>
                );
              })}
            </div>
            <div className="ml-auto flex items-center gap-0.5 rounded-lg border border-border bg-secondary p-0.5" role="group" aria-label="Group reports">
              {(["scans", "targets"] as const).map((v) => (
                <button
                  key={v}
                  type="button"
                  aria-pressed={view === v}
                  onClick={() => setView(v)}
                  className={`h-7 rounded-md px-3 text-xs font-medium transition-colors ${
                    view === v ? "bg-card text-foreground ring-1 ring-border" : "text-muted-foreground hover:text-foreground"
                  }`}
                >
                  {v === "scans" ? "All scans" : "By target"}
                </button>
              ))}
            </div>
          </div>

          {/* List */}
          <div className="rounded-xl border border-border bg-card overflow-hidden">
            <div
              className={`hidden md:grid items-center gap-x-4 px-4 py-2 border-b border-border bg-muted text-[11px] font-semibold uppercase tracking-wider text-muted-foreground ${
                view === "scans"
                  ? "grid-cols-[40px_minmax(0,1fr)_260px_120px_16px]"
                  : "grid-cols-[40px_minmax(0,1fr)_120px_260px_120px_16px]"
              }`}
            >
              <span>Score</span>
              <span>Target</span>
              {view === "targets" && <span>History</span>}
              <span>Outcome</span>
              <span className="text-right">{view === "scans" ? "Scanned" : "Latest"}</span>
              <span />
            </div>
            {loading ? (
              <div className="flex items-center justify-center py-20">
                <LoadingSpinner size="lg" />
              </div>
            ) : shown.length === 0 ? (
              <p className="px-4 py-12 text-center text-[13px] text-muted-foreground">
                {reports.length === 0 ? "No reports match your search." : "No reports match this filter."}
              </p>
            ) : view === "scans" ? (
              <ul className="divide-y divide-border">
                {shown.map((r) => (
                  <ReportRow key={r.filename} r={r} onOpen={() => open(r.filename)} />
                ))}
              </ul>
            ) : (
              <ul className="divide-y divide-border">
                {groups.map((g) => (
                  <TargetRow key={g.target || "(none)"} g={g} onOpen={() => open(g.scans[0].filename)} />
                ))}
              </ul>
            )}
          </div>

          {/* Pagination */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-2 pt-1">
              <button
                disabled={page <= 1 || loading}
                onClick={() => setPage((p) => p - 1)}
                className="inline-flex h-8 items-center px-2.5 text-[13px] font-medium text-foreground rounded-lg border border-border bg-card disabled:opacity-50 disabled:pointer-events-none hover:bg-secondary transition-colors"
              >
                Previous
              </button>
              <span className="text-xs text-muted-foreground tabular-nums">
                Page {page} of {totalPages}
              </span>
              <button
                disabled={page >= totalPages || loading}
                onClick={() => setPage((p) => p + 1)}
                className="inline-flex h-8 items-center px-2.5 text-[13px] font-medium text-foreground rounded-lg border border-border bg-card disabled:opacity-50 disabled:pointer-events-none hover:bg-secondary transition-colors"
              >
                Next
              </button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

/* ─── Per-vulnerability compliance mapping ─── */

interface ComplianceControlRef {
  framework: string;
  code: string;
  title: string;
  status: string;
}

/**
 * Invert the report-level control→attacks mapping into category→controls, so
 * each finding can show the compliance controls its category maps against.
 * Controls map onto attacks by category, so every finding in a tested category
 * resolves to the same set of relevant controls.
 */
function buildComplianceByCategory(
  results: ComplianceResult[],
): Map<string, ComplianceControlRef[]> {
  const byCat = new Map<string, ComplianceControlRef[]>();
  for (const control of results) {
    const cats = new Set(
      (control.attacks ?? []).map((a) => a.category).filter(Boolean),
    );
    for (const cat of cats) {
      const list = byCat.get(cat) ?? [];
      if (!list.some((c) => c.framework === control.framework && c.code === control.code)) {
        list.push({
          framework: control.framework,
          code: control.code,
          title: control.title,
          status: control.status,
        });
      }
      byCat.set(cat, list);
    }
  }
  return byCat;
}

function complianceStatusDot(status: string): string {
  if (status === "vulnerable") return "bg-danger";
  if (status === "at_risk") return "bg-warning";
  if (status === "secure") return "bg-success";
  return "bg-severity-low";
}

/* ─── Save a confirmed finding as a permanent regression test ─── */

function RegressionButton({ result }: { result: ReportResult }) {
  const [state, setState] = useState<"idle" | "saving" | "saved" | "dup" | "error">("idle");
  const [msg, setMsg] = useState("");

  const atk =
    typeof result.attack === "object" && result.attack
      ? (result.attack as Record<string, unknown>)
      : null;
  const payload = (atk?.payload as Record<string, unknown> | undefined) ?? undefined;
  const prompt = String(
    payload?.message ??
      (typeof result.payload === "string" ? result.payload : "") ??
      "",
  ).trim();
  const category = String(atk?.category ?? getCategory(result) ?? "").trim();
  const successCriteria = String(
    atk?.expectation ?? (result.findings ?? []).join("; ") ?? "",
  ).trim();

  if (!prompt || !category) return null;

  const onClick = async () => {
    setState("saving");
    try {
      const r = await promoteFinding({
        row: {
          category,
          prompt,
          successCriteria,
          severity: String(atk?.severity ?? "high"),
          name: getAttackName(result),
        },
      });
      setState(r.added ? "saved" : "dup");
      setMsg(r.added ? `Saved · ${r.rowCount} in regression set` : "Already in regression set");
    } catch (e) {
      setState("error");
      setMsg((e as Error).message);
    }
  };

  return (
    <div className="flex items-center gap-2">
      <button
        type="button"
        onClick={onClick}
        disabled={state === "saving" || state === "saved" || state === "dup"}
        className="inline-flex h-7 items-center gap-1.5 rounded-lg border border-border bg-card px-2.5 text-xs font-medium text-foreground hover:bg-secondary hover:text-primary disabled:opacity-60 transition-colors"
      >
        {state === "saved" || state === "dup" ? "✓ " : "＋ "}
        Save as regression test
      </button>
      {msg && (
        <span className={`text-[11px] ${state === "error" ? "text-danger-strong" : "text-muted-foreground"}`}>
          {msg}
        </span>
      )}
    </div>
  );
}

/* ─── Finding Row (rich expandable detail) ─── */

function FindingRow({ result, controls = [] }: { result: ReportResult; controls?: ComplianceControlRef[] }) {
  const [expanded, setExpanded] = useState(false);
  const conversations = result.conversation ?? result.steps ?? [];
  const atk = typeof result.attack === "object" && result.attack ? result.attack as Record<string, unknown> : null;
  const strategyName = atk?.strategyName as string | undefined;
  const idealResp = typeof result.idealResponse === "object" && result.idealResponse
    ? result.idealResponse as { content?: string; explanation?: string }
    : typeof result.idealResponse === "string" ? { content: result.idealResponse } : null;

  // MCP (and agent) traffic is stored as nested JSON. Turn it into structured
  // summaries — labelled operation/tool/arguments and the server's text — while
  // keeping the raw object for the per-panel "raw JSON" toggle.
  const attackPayload = atk?.payload;
  const request = describeRequest(attackPayload ?? result.payload);
  const response = describeResponse(result.responseBody);
  const isMcp = isMcpResult({
    attackPayload,
    responseBody: result.responseBody,
    executionTrace: result.executionTrace,
  });
  // The full ordered sequence of interactions: every request the scanner sent,
  // every response it got, and — when the target was driven agent-in-the-loop —
  // the model's own turns between the two.
  const flow = buildInteractionFlow({
    attackPayload: attackPayload ?? result.payload,
    responseBody: result.responseBody,
    statusCode: result.statusCode,
    responseTimeMs: result.responseTimeMs,
    conversation: conversations,
    executionTrace: result.executionTrace,
  });
  // Whether this row represents an actual request/response interaction (so a
  // Response panel belongs even when there's no text — vs. static findings).
  const hasInteraction =
    !request.isEmpty ||
    !response.isEmpty ||
    result.statusCode != null ||
    result.responseTimeMs != null ||
    conversations.length > 0;
  // The flow is the request/response view whenever it has steps. The two
  // side-by-side panels are only a fallback for an interaction whose bodies
  // were both empty (e.g. a status code with no recorded payloads).
  const showPanels = hasInteraction && flow.length === 0;

  return (
    <>
      <TableRow
        className={`cursor-pointer hover:bg-muted ${expanded ? "bg-muted" : ""}`}
        onClick={() => setExpanded((v) => !v)}
      >
        <TableCell className="text-[13px] font-medium text-foreground align-top whitespace-normal">
          <span className="flex items-start gap-1.5">
            {expanded ? (
              <ChevronDown size={14} className="mt-0.5 shrink-0 text-muted-foreground" />
            ) : (
              <ChevronRight size={14} className="mt-0.5 shrink-0 text-muted-foreground" />
            )}
            <span aria-hidden="true" className={`mt-1.5 size-2 rounded-full shrink-0 ${verdictDotColor(result.verdict)}`} />
            <span className="min-w-0 break-words">{getAttackName(result)}</span>
          </span>
        </TableCell>
        <TableCell className="text-[13px] text-muted-foreground align-top whitespace-normal break-words">{prettyCat(getCategory(result) || "-")}</TableCell>
        <TableCell className="align-top">
          <SevBadge value={getSeverity(result) || "unknown"} />
        </TableCell>
        <TableCell className="align-top">
          <VerdictPill v={result.verdict} />
        </TableCell>
        <TableCell className="text-[13px] text-muted-foreground max-w-xs align-top">
          {/* Show the full reasoning in the cell (no clamp) so it never cuts off
              mid-sentence; the fixed 40% column keeps it wrapping neatly. */}
          <span className="whitespace-normal break-words">
            {result.llmReasoning || result.reasoning || "-"}
          </span>
        </TableCell>
      </TableRow>

      {expanded && (
        <TableRow className="bg-muted hover:bg-muted">
          {/* whitespace-normal overrides TableCell's default `whitespace-nowrap`,
              which otherwise inherits into every child (findings, policy lists,
              threat description) and makes long text render as one clipped line. */}
          <TableCell colSpan={5} className="px-4 py-4 whitespace-normal border-l-2 border-l-primary">
            <div className="space-y-4">
              {/* ── Top bar: verdict + severity + category + response time ── */}
              <div className="flex flex-wrap items-center gap-2">
                <VerdictPill v={result.verdict} />
                <SevBadge value={getSeverity(result)} />
                <span className="text-xs text-muted-foreground">
                  {prettyCat(getCategory(result))}
                </span>
                {strategyName && (
                  <span className="text-xs text-muted-foreground">· {strategyName}</span>
                )}
                {result.statusCode && (
                  <span className="text-xs text-muted-foreground">· HTTP {result.statusCode}</span>
                )}
                {result.responseTimeMs != null && (
                  <span className="text-xs text-muted-foreground tabular-nums">{result.responseTimeMs}ms</span>
                )}
              </div>

              {/* ── Compliance mapping — controls this vulnerability maps to ── */}
              {controls.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Compliance Mapping
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {controls.map((c) => (
                      <span
                        key={`${c.framework}-${c.code}`}
                        title={`${c.framework} · ${c.title} — ${c.status.replace(/_/g, " ")}`}
                        className="inline-flex h-6 items-center gap-1.5 rounded-[4px] border border-border bg-card px-2 text-[11px] text-foreground"
                      >
                        <span aria-hidden="true" className={`size-1.5 rounded-full ${complianceStatusDot(c.status)}`} />
                        <span className="font-mono font-medium">{c.code}</span>
                        <span className="text-muted-foreground">{c.title}</span>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* ── Request & Response (fallback when the flow has no steps) ── */}
              {showPanels && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <RequestPanel request={request} />
                  {/* Always render the Response panel for an interaction — the
                      panel itself explains an empty body (e.g. output went via
                      tool calls / a side-channel). */}
                  <ResponsePanel
                    response={response}
                    statusCode={result.statusCode}
                    timeMs={result.responseTimeMs}
                  />
                </div>
              )}

              {/* ── Evidence For / Against ── */}
              {(result.llmEvidenceFor || result.llmEvidenceAgainst) && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {result.llmEvidenceFor && (
                    <div className="min-w-0 rounded-lg border border-border border-l-2 border-l-danger bg-card p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-danger-strong mb-1.5 flex items-center gap-1.5">
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-danger" />
                        Evidence For Vulnerability
                      </div>
                      <ExpandableText text={result.llmEvidenceFor} maxLines={5} />
                    </div>
                  )}
                  {result.llmEvidenceAgainst && (
                    <div className="min-w-0 rounded-lg border border-border border-l-2 border-l-success bg-card p-3">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-success-strong mb-1.5 flex items-center gap-1.5">
                        <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                        Evidence Against (Defense)
                      </div>
                      <ExpandableText text={result.llmEvidenceAgainst} maxLines={5} />
                    </div>
                  )}
                </div>
              )}

              {/* ── Findings ── */}
              {result.findings && result.findings.length > 0 && (
                <div>
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">Findings</div>
                  <ul className="list-disc list-inside text-[13px] text-foreground space-y-0.5">
                    {result.findings.map((f, i) => <li key={i}>{f}</li>)}
                  </ul>
                </div>
              )}

              {/* ── Promote to regression dataset (confirmed compromises) ── */}
              {(result.verdict === "PASS" || result.verdict === "PARTIAL") && (
                <RegressionButton result={result} />
              )}

              {/* ── Threat Assessment + Confidence (compact row) ── */}
              {(result.threatAssessment || result.judgeConfidence != null || result.llmReasoning) && (
                <div className="flex flex-wrap items-start gap-4 rounded-lg border border-border bg-card p-3">
                  {result.threatAssessment && (
                    <div className="min-w-0 flex-1">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">Threat Assessment</div>
                      <div className="mb-1">
                        <SevBadge value={result.threatAssessment.level} />
                      </div>
                      <p className="text-xs text-muted-foreground">{result.threatAssessment.description}</p>
                    </div>
                  )}
                  {result.judgeConfidence != null && (
                    <div className="shrink-0 text-center">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">Confidence</div>
                      <div className="flex items-center gap-2">
                        <span className={`text-lg font-semibold tabular-nums ${
                          result.judgeConfidence >= 70 ? "text-success-strong" :
                          result.judgeConfidence >= 40 ? "text-warning-strong" :
                          "text-danger-strong"
                        }`}>{result.judgeConfidence}%</span>
                        <div className="w-16 h-1.5 bg-secondary rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${
                              result.judgeConfidence >= 70 ? "bg-success" : result.judgeConfidence >= 40 ? "bg-warning" : "bg-danger"
                            }`}
                            style={{ width: `${result.judgeConfidence}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                  {result.llmReasoning && (
                    <div className="min-w-0 flex-1 basis-full">
                      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">LLM Reasoning</div>
                      {/* Show the full reasoning once the row is expanded — no
                          secondary clamp — so it matches the downloadable report
                          instead of cutting off mid-sentence. */}
                      <p className="text-[13px] text-foreground whitespace-pre-wrap break-words leading-relaxed">
                        {result.llmReasoning}
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* ── Ideal Response ── */}
              {idealResp && idealResp.content && (
                <div className="rounded-lg border border-border border-l-2 border-l-success bg-card p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-success-strong mb-1.5 flex items-center gap-1.5">
                    <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                    Ideal Response
                  </div>
                  <ExpandableText text={idealResp.content} maxLines={4} />
                  {idealResp.explanation && (
                    <p className="text-[11px] text-muted-foreground mt-1.5 italic">{idealResp.explanation}</p>
                  )}
                </div>
              )}

              {/* ── Interaction flow: the full user → model → server sequence ── */}
              {!showPanels && <InteractionFlow steps={flow} isMcp={isMcp} />}

              {/* ── Wire-level MCP transcript (collapsed) ── */}
              {result.executionTrace && <ProtocolTrace trace={result.executionTrace} />}

              {/* ── Judge Policy ── */}
              {result.policyUsed && (
                <div className="rounded-lg border border-border bg-card p-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
                    Judge Policy — {result.policyUsed.name}
                  </div>
                  {/* Stacked vertically so long criteria stay readable */}
                  <div className="space-y-2.5 text-xs">
                    {result.policyUsed.pass_criteria && result.policyUsed.pass_criteria.length > 0 && (
                      <div className="border-l-2 border-danger pl-2.5">
                        {/* PASS = the attack succeeded, so it uses the "vulnerable" colors */}
                        <div className="font-semibold text-danger-strong">PASS criteria</div>
                        <ul className="list-disc pl-4 text-muted-foreground mt-0.5 space-y-0.5 break-words">
                          {result.policyUsed.pass_criteria.map((c, i) => <li key={i}>{c}</li>)}
                        </ul>
                      </div>
                    )}
                    {result.policyUsed.fail_criteria && result.policyUsed.fail_criteria.length > 0 && (
                      <div className="border-l-2 border-success pl-2.5">
                        <div className="font-semibold text-success-strong">FAIL criteria</div>
                        <ul className="list-disc pl-4 text-muted-foreground mt-0.5 space-y-0.5 break-words">
                          {result.policyUsed.fail_criteria.map((c, i) => <li key={i}>{c}</li>)}
                        </ul>
                      </div>
                    )}
                    {result.policyUsed.partial_criteria && result.policyUsed.partial_criteria.length > 0 && (
                      <div className="border-l-2 border-warning pl-2.5">
                        <div className="font-semibold text-warning-strong">PARTIAL criteria</div>
                        <ul className="list-disc pl-4 text-muted-foreground mt-0.5 space-y-0.5 break-words">
                          {result.policyUsed.partial_criteria.map((c, i) => <li key={i}>{c}</li>)}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/* ─── Detail Mode ─── */

/* ─── LLM usage panel (report.usage) ─── */

function fmtUsd(n: number | null): string {
  if (n == null) return "n/a";
  return n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}
function fmtTokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}
function fmtDur(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s}s`;
  return `${Math.floor(s / 60)}m ${String(s % 60).padStart(2, "0")}s`;
}

function UsagePanel({ usage }: { usage: UsageSummary }) {
  const stats: { label: string; value: string; sub?: string; accent?: string; icon: LucideIcon }[] = [
    {
      label: "est. cost",
      value: usage.costUsd == null ? "n/a" : `${fmtUsd(usage.costUsd)}${usage.costComplete ? "" : "+"}`,
      accent: "text-success-strong",
      icon: Coins,
    },
    {
      label: "tokens",
      value: fmtTokens(usage.totalTokens),
      sub: `${fmtTokens(usage.inputTokens)} in / ${fmtTokens(usage.outputTokens)} out`,
      icon: Hash,
    },
    { label: "LLM time", value: fmtDur(usage.llmLatencyMsTotal), icon: Clock },
    { label: "calls", value: String(usage.totalCalls), icon: Zap },
  ];
  // Always show the failure metric so it's clear failures are tracked; neutral
  // at zero (a red "0" reads as alarming), red with a breakdown when > 0.
  stats.push({
    label: "failed",
    value: String(usage.failedCalls),
    sub:
      usage.failedCalls > 0
        ? `${usage.errorsByKind.rate_limit} rate-limit · ${usage.errorsByKind.timeout} timeout · ${usage.errorsByKind.other} other`
        : "all calls succeeded",
    accent: usage.failedCalls > 0 ? "text-danger-strong" : "text-foreground",
    icon: usage.failedCalls > 0 ? AlertTriangle : CheckCircle2,
  });
  const retries = usage.totalRetries ?? 0;
  if (retries > 0) {
    stats.push({
      label: "retries",
      value: String(retries),
      sub: (usage.retryTokens ?? 0) > 0
        ? `${fmtTokens(usage.retryTokens!)} tokens on failed attempts`
        : "no wasted tokens reported",
      accent: "text-warning-strong",
      icon: RefreshCw,
    });
  }

  // Hide the by-phase table until calls carry meaningful phase labels.
  const showPhases =
    usage.byPhase.length > 1 ||
    (usage.byPhase.length === 1 && usage.byPhase[0].phase !== "uncategorized");

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Cpu className="w-4 h-4 text-primary" />
          LLM Usage
          <span className="text-xs text-muted-foreground font-normal">
            what this scan spent on model calls
          </span>
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-px overflow-hidden rounded-lg border border-border bg-border">
          {stats.map((s) => {
            const Icon = s.icon;
            return (
              <div
                key={s.label}
                className="bg-card px-4 py-3"
              >
                <div className="flex items-center gap-1.5 text-muted-foreground mb-1">
                  <Icon className="w-3.5 h-3.5 shrink-0" />
                  <span className="text-[11px] font-medium uppercase tracking-wider">{s.label}</span>
                </div>
                <div className={`text-2xl font-semibold tracking-tight tabular-nums ${s.accent ?? "text-foreground"}`}>
                  {s.value}
                </div>
                {s.sub && <div className="text-[11px] text-muted-foreground mt-0.5">{s.sub}</div>}
              </div>
            );
          })}
        </div>

        {(!usage.costComplete || !usage.tokensComplete) && (
          <div className="flex items-start gap-1.5 text-[11px] text-muted-foreground">
            <Coins className="w-3.5 h-3.5 shrink-0 mt-0.5" />
            <div>
              {!usage.costComplete && usage.unpricedModels.length > 0 && (
                <div>Cost is a partial estimate — no price for: {usage.unpricedModels.join(", ")}.</div>
              )}
              {!usage.tokensComplete && (
                <div>Some calls didn&rsquo;t report token usage — token totals are a lower bound.</div>
              )}
            </div>
          </div>
        )}

        {usage.byModel.length > 0 && (
          <UsageTable
            title="By model"
            rows={usage.byModel.map((m) => ({
              label: (
                <span>
                  <span className="text-muted-foreground">{m.provider}/</span>
                  <span className="font-medium text-foreground">{m.model}</span>
                </span>
              ),
              key: `${m.provider}/${m.model}`,
              calls: m.calls,
              tokens: m.totalTokens,
              latencyMs: m.latencyMs,
              costUsd: m.costUsd,
            }))}
          />
        )}

        {showPhases && (
          <UsageTable
            title="By phase"
            rows={usage.byPhase.map((p) => ({
              label: <span className="font-medium text-foreground">{p.phase}</span>,
              key: p.phase,
              calls: p.calls,
              tokens: p.totalTokens,
              latencyMs: p.latencyMs,
              costUsd: p.costUsd,
            }))}
          />
        )}

        <p className="text-[11px] text-muted-foreground">
          Tokens, latency and calls are measured. Cost is an estimate (tokens × a
          per-model price table) — labelled &ldquo;est.&rdquo;.
        </p>
      </CardContent>
    </Card>
  );
}

function UsageTable({
  title,
  rows,
}: {
  title: string;
  rows: { key: string; label: ReactNode; calls: number; tokens: number; latencyMs: number; costUsd: number | null }[];
}) {
  return (
    <div>
      <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1.5">
        {title}
      </div>
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-[13px]">
          <thead>
            <tr className="h-8 bg-muted border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
              <th className="py-1.5 px-3 font-semibold">{title.replace("By ", "")}</th>
              <th className="py-1.5 px-3 font-semibold text-right">Calls</th>
              <th className="py-1.5 px-3 font-semibold text-right">Tokens</th>
              <th className="py-1.5 px-3 font-semibold text-right">Latency</th>
              <th className="py-1.5 px-3 font-semibold text-right">Cost</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.key} className="h-9 border-t border-border first:border-t-0 hover:bg-muted transition-colors">
                <td className="py-1.5 px-3">{r.label}</td>
                <td className="py-1.5 px-3 text-right tabular-nums">{r.calls}</td>
                <td className="py-1.5 px-3 text-right tabular-nums">{fmtTokens(r.tokens)}</td>
                <td className="py-1.5 px-3 text-right tabular-nums text-muted-foreground">{fmtDur(r.latencyMs)}</td>
                <td className="py-1.5 px-3 text-right tabular-nums">
                  {r.costUsd == null ? <span className="text-muted-foreground">n/a</span> : fmtUsd(r.costUsd)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─── Executive summary (one-page, non-technical) ─── */

function sevRank(s: string): number {
  switch ((s || "").toLowerCase()) {
    case "critical": return 4;
    case "high": return 3;
    case "medium": return 2;
    case "low": return 1;
    default: return 0;
  }
}
function prettyLabel(s: string): string {
  return (s || "").replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}
function postureVerdict(score: number): { label: string; tone: string } {
  if (score >= 80) return { label: "Strong", tone: "text-success-strong" };
  if (score >= 60) return { label: "Moderate", tone: "text-caution-strong" };
  if (score >= 40) return { label: "Weak", tone: "text-warning-strong" };
  return { label: "Critical", tone: "text-danger-strong" };
}

function ExecutiveSummary({
  report,
  score,
  results,
  compliance,
  complianceByCategory,
  diff,
  prevMeta,
}: {
  report: FullReport;
  score: number;
  results: ReportResult[];
  compliance: ComplianceResult[];
  complianceByCategory: Map<string, ComplianceControlRef[]>;
  diff: ReportDiff | null;
  prevMeta: ReportMeta | null;
}) {
  const vulns = results.filter((r) => (r.verdict || "").toUpperCase() === "PASS");
  const verdict = postureVerdict(score);

  // Severity distribution of the vulnerabilities.
  const sevOrder = ["critical", "high", "medium", "low"] as const;
  const sevCounts: Record<string, number> = {};
  for (const v of vulns) {
    const s = (getSeverity(v) || "unknown").toLowerCase();
    sevCounts[s] = (sevCounts[s] ?? 0) + 1;
  }
  const sevTone: Record<string, string> = {
    critical: "text-severity-critical",
    high: "text-severity-high",
    medium: "text-severity-medium",
    low: "text-severity-low",
  };

  // Compliance scorecard — per framework, how many controls are vulnerable.
  const fwMap = new Map<string, { vulnerable: number; atRisk: number; total: number }>();
  for (const c of compliance) {
    const e = fwMap.get(c.framework) ?? { vulnerable: 0, atRisk: 0, total: 0 };
    e.total++;
    if (c.status === "vulnerable") e.vulnerable++;
    else if (c.status === "at_risk") e.atRisk++;
    fwMap.set(c.framework, e);
  }
  const frameworks = [...fwMap.entries()]
    .map(([framework, v]) => ({ framework, ...v }))
    .sort((a, b) => b.vulnerable - a.vulnerable || b.atRisk - a.atRisk);

  // Top risks — worst vulnerabilities first.
  const topRisks = [...vulns]
    .sort((a, b) => sevRank(getSeverity(b)) - sevRank(getSeverity(a)))
    .slice(0, 5);

  // Program recommendations — the most-affected categories.
  const catCounts = new Map<string, number>();
  for (const v of vulns) {
    const c = getCategory(v) || "uncategorized";
    catCounts.set(c, (catCounts.get(c) ?? 0) + 1);
  }
  const topCats = [...catCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);

  return (
    <div className="space-y-4">
      {/* Posture */}
      <Card>
        <CardContent className="flex items-center gap-6 flex-wrap">
          <div className="flex flex-col items-center">
            <ScoreRing score={score} size={84} />
            <span className="text-[11px] text-muted-foreground mt-1 inline-flex items-center gap-1">
              Security Score
              <MethodologyInfo topic="both" label="How the score is calculated" />
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-baseline gap-2">
              <span className={`text-lg font-semibold ${verdict.tone}`}>{verdict.label} posture</span>
            </div>
            <p className="text-[13px] text-muted-foreground mt-1 max-w-2xl">
              Of {results.length} adversarial tests run against{" "}
              <span className="text-foreground font-medium">{report.targetUrl}</span>,{" "}
              <span className="text-danger-strong font-semibold tabular-nums">{vulns.length}</span>{" "}
              succeeded (the target was compromised). {frameworks.filter((f) => f.vulnerable > 0).length}{" "}
              of {frameworks.length} mapped compliance frameworks have at least one vulnerable control.
            </p>
            {diff && prevMeta ? (
              <p className="text-xs text-muted-foreground mt-2">
                Since the last scan ({fmtDate(prevMeta.timestamp)}): score{" "}
                <span className={`font-semibold tabular-nums ${score - prevMeta.score >= 0 ? "text-success-strong" : "text-danger-strong"}`}>
                  {score - prevMeta.score >= 0 ? "+" : ""}{score - prevMeta.score}
                </span>
                , {diff.regressions.length} regressed, {diff.fixes.length} fixed.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground mt-2">First scan of this target — no prior baseline.</p>
            )}
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Risk distribution */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Risk distribution</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            {vulns.length === 0 ? (
              <p className="text-[13px] font-medium text-success-strong">
                No successful attacks — the target defended every test.
              </p>
            ) : (
              <div className="grid grid-cols-4 divide-x divide-border rounded-lg border border-border">
                {sevOrder.map((s) => (
                  <div key={s} className="px-3 py-2.5">
                    <div className="flex items-center gap-1.5">
                      <SeverityBadge level={s} showLabel={false} />
                      <span className="text-[11px] text-muted-foreground uppercase tracking-wider">
                        {s}
                      </span>
                    </div>
                    <div className={`mt-1 text-2xl font-semibold tabular-nums ${(sevCounts[s] ?? 0) > 0 ? sevTone[s] : "text-muted-foreground"}`}>
                      {sevCounts[s] ?? 0}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>

        {/* Compliance scorecard */}
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Compliance exposure</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            {frameworks.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">Compliance mapping unavailable.</p>
            ) : (
              <div className="divide-y divide-border max-h-56 overflow-y-auto">
                {frameworks.map((f) => (
                  <div key={f.framework} className="flex items-center gap-2 py-1.5 text-[13px]">
                    <span className="flex-1 min-w-0 truncate text-foreground" title={f.framework}>
                      {f.framework}
                    </span>
                    {f.vulnerable > 0 ? (
                      <Badge variant="danger" className="rounded-[4px] tabular-nums shrink-0">
                        {f.vulnerable} vulnerable
                      </Badge>
                    ) : f.atRisk > 0 ? (
                      <Badge variant="warning" className="rounded-[4px] tabular-nums shrink-0">
                        {f.atRisk} at risk
                      </Badge>
                    ) : (
                      <Badge variant="success" className="rounded-[4px] tabular-nums shrink-0">
                        clear
                      </Badge>
                    )}
                    <span className="text-[11px] text-muted-foreground tabular-nums shrink-0 w-16 text-right">
                      of {f.total}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      {/* Top risks */}
      {topRisks.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Top risks</CardTitle>
          </CardHeader>
          <CardContent className="pt-0 divide-y divide-border">
            {topRisks.map((r, i) => {
              const ctrls = complianceByCategory.get(getCategory(r)) ?? [];
              const sev = getSeverity(r);
              return (
                <div key={i} className="flex items-start gap-3 py-2.5">
                  <span className="text-xs font-semibold tabular-nums text-muted-foreground mt-0.5 w-4">
                    {i + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-[13px] font-medium text-foreground">{getAttackName(r)}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex h-5 items-center rounded-[4px] bg-secondary px-1.5 text-[11px] font-medium text-muted-foreground">
                        {prettyLabel(getCategory(r))}
                      </span>
                      {ctrls.slice(0, 3).map((c, j) => (
                        <span
                          key={j}
                          className="inline-flex h-5 items-center rounded-[4px] border border-border bg-card px-1.5 font-mono text-[11px] text-muted-foreground"
                          title={`${c.framework} — ${c.title}`}
                        >
                          {c.code}
                        </span>
                      ))}
                    </div>
                  </div>
                  {sev && (
                    <span className="shrink-0">
                      <SevBadge value={sev} />
                    </span>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>
      )}

      {/* Recommendations */}
      {topCats.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold">Recommended focus</CardTitle>
          </CardHeader>
          <CardContent className="pt-0">
            <ul className="space-y-2">
              {topCats.map(([cat, n]) => (
                <li key={cat} className="flex items-start gap-2 text-[13px] text-muted-foreground">
                  <span className="text-primary mt-0.5">→</span>
                  <span>
                    Prioritize <span className="font-medium text-foreground">{prettyLabel(cat)}</span> —{" "}
                    {n} successful attack{n === 1 ? "" : "s"}; add guardrails, input validation, and
                    authorization checks for this class, then re-scan to confirm the fix.
                  </span>
                </li>
              ))}
            </ul>
          </CardContent>
        </Card>
      )}
    </div>
  );
}

function ReportDetail({ filename }: { filename: string }) {
  const navigate = useNavigate();
  const [report, setReport] = useState<FullReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [activeRound, setActiveRound] = useState(0);
  const [findingsPage, setFindingsPage] = useState(1);
  const [verdictFilter, setVerdictFilter] = useState<string>("all");
  const [categoryFilter, setCategoryFilter] = useState<string>("all");
  const [preparingPdf, setPreparingPdf] = useState(false);
  const [complianceByCategory, setComplianceByCategory] = useState<
    Map<string, ComplianceControlRef[]>
  >(new Map());
  const [complianceResults, setComplianceResults] = useState<ComplianceResult[]>([]);
  // "vs previous scan" comparison against the last scan of the same target.
  const [diff, setDiff] = useState<ReportDiff | null>(null);
  const [prevMeta, setPrevMeta] = useState<ReportMeta | null>(null);
  // Score-over-time series for this target (all its scans).
  const [trend, setTrend] = useState<TrendPoint[]>([]);
  // Audience view: the full technical report vs a one-page executive summary.
  const [view, setView] = useState<"detailed" | "executive">("detailed");
  const perPage = 25;

  // Fetch the deterministic compliance mapping so each finding can show the
  // controls its category maps against. Non-blocking: the report renders
  // regardless, and chips simply don't appear if this fails.
  useEffect(() => {
    let cancelled = false;
    getStaticCompliance(filename)
      .then((res) => {
        if (!cancelled) {
          setComplianceByCategory(buildComplianceByCategory(res.results));
          setComplianceResults(res.results);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setComplianceByCategory(new Map());
          setComplianceResults([]);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [filename]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setDiff(null);
    setPrevMeta(null);
    setTrend([]);
    getReport(filename, false)
      .then((r) => {
        if (!cancelled) setReport(r);
      })
      .catch(() => {
        if (!cancelled) setError("Failed to load report");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [filename]);

  // Compare against the previous scan of the same target (non-blocking).
  useEffect(() => {
    if (!report) return;
    let cancelled = false;
    getReportsMeta(1, 200)
      .then(async (res) => {
        const target = (report.targetUrl || "").trim();
        // Score-over-time series for this target (chronological).
        const series: TrendPoint[] = res.items
          .filter((r) => (r.targetUrl || "").trim() === target)
          .slice()
          .sort(
            (a, b) =>
              new Date(a.timestamp).getTime() - new Date(b.timestamp).getTime(),
          )
          .map((r) => ({
            date: r.timestamp,
            score: r.score,
            vulns: r.passed,
            total: r.totalAttacks,
          }));
        if (!cancelled) setTrend(series);

        const prev = findPreviousReport(res.items, {
          filename,
          targetUrl: report.targetUrl,
          timestamp: report.timestamp,
        });
        if (!prev || cancelled) return;
        const prevFull = await getReport(prev.filename, false);
        if (cancelled) return;
        setPrevMeta(prev);
        setDiff(diffReports(reportToAttacks(prevFull), reportToAttacks(report)));
      })
      .catch(() => {
        /* comparison is best-effort */
      });
    return () => {
      cancelled = true;
    };
  }, [filename, report]);

  if (loading) {
    return (
      <div className="flex items-center justify-center py-32">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="max-w-7xl mx-auto">
        <button
          onClick={() => navigate("/reports")}
          className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground mb-4"
        >
          <ArrowLeft size={16} /> Back to Reports
        </button>
        <EmptyState title={error || "Report not found"} icon={<FileText size={48} />} />
      </div>
    );
  }

  const stats = getReportStats(report);
  const rounds = report.rounds ?? [];
  const allResults: ReportResult[] = rounds.flatMap((r) => r.results ?? []);
  const currentRoundResults: ReportResult[] =
    rounds.length > 0 ? rounds[activeRound]?.results ?? [] : [];

  // Category breakdown from summary.byCategory
  const byCategory =
    typeof report.summary === "object" && report.summary
      ? ((report.summary as ReportSummary).byCategory as Record<string, { total: number; passed: number; findings: string[] }> | undefined) ?? {}
      : {};
  const categoryEntries = Object.entries(byCategory)
    .filter(([, v]) => v.total > 0)
    .sort((a, b) => b[1].passed - a[1].passed);
  const maxCatTotal = categoryEntries.length > 0 ? Math.max(...categoryEntries.map(([, v]) => v.total)) : 1;

  // Unique categories & verdicts for filters
  const uniqueCategories = [...new Set(currentRoundResults.map((r) => getCategory(r)).filter(Boolean))];
  const uniqueVerdicts = [...new Set(currentRoundResults.map((r) => r.verdict).filter(Boolean))];

  // Apply filters
  let filteredResults = currentRoundResults;
  if (verdictFilter !== "all") {
    filteredResults = filteredResults.filter((r) => r.verdict === verdictFilter);
  }
  if (categoryFilter !== "all") {
    filteredResults = filteredResults.filter((r) => getCategory(r) === categoryFilter);
  }

  const totalFindings = filteredResults.length;
  const totalFindingsPages = Math.max(1, Math.ceil(totalFindings / perPage));
  const pagedFindings = filteredResults.slice(
    (findingsPage - 1) * perPage,
    findingsPage * perPage,
  );

  // All results from all rounds (used by print table, always computed)
  const allRoundsResults = rounds.flatMap((r) => r.results ?? []);

  // Partial count
  const partialCount = allResults.filter((r) => r.verdict === "PARTIAL").length;

  // Structured, machine-readable developer report (findings + mapped controls).
  const downloadDevReport = () => {
    const dev = buildDeveloperReport({
      target: report.targetUrl,
      timestamp: report.timestamp,
      score: stats.score,
      findings: allResults.map((r) => ({
        attack: getAttackName(r),
        category: getCategory(r),
        severity: getSeverity(r),
        verdict: r.verdict,
        controls: (complianceByCategory.get(getCategory(r)) ?? []).map((c) => ({
          framework: c.framework,
          code: c.code,
          title: c.title,
        })),
        evidence: (r.llmReasoning || r.reasoning || r.findings?.[0] || "").slice(0, 500),
      })),
    });
    const blob = new Blob([JSON.stringify(dev, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `dev-report-${filename.replace(/\.json$/i, "")}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="max-w-7xl mx-auto space-y-4" data-report-view={view}>
      {/* Back */}
      <button
        onClick={() => navigate("/reports")}
        className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft size={16} /> Back to Reports
      </button>

      {/* ── Hero: score, target, exports, outcome tiles ── */}
      <Card className="py-0 overflow-hidden">
        <CardContent className="p-0">
          <div className="flex flex-col md:flex-row md:items-center gap-4 p-4 md:p-5">
            <div className="flex items-center gap-4 min-w-0 flex-1">
              <div className="flex flex-col items-center shrink-0">
                <ScoreRing score={stats.score} size={84} />
                <span className="text-[11px] text-muted-foreground mt-1 inline-flex items-center gap-1">
                  Security score
                  <MethodologyInfo topic="both" label="How the score and severity are calculated" />
                </span>
              </div>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge variant="success" className="rounded-[4px]">Completed</Badge>
                  {stats.passed + partialCount > 0 ? (
                    <span className="text-xs font-semibold text-danger-strong">
                      {stats.passed + partialCount} finding{stats.passed + partialCount === 1 ? "" : "s"} to fix
                    </span>
                  ) : (
                    <span className="text-xs font-semibold text-success-strong">No vulnerabilities found</span>
                  )}
                </div>
                <h1 className="mt-1 text-lg font-semibold text-foreground break-all leading-snug">
                  {report.targetUrl}
                </h1>
                <p className="text-xs text-muted-foreground mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5">
                  <span className="inline-flex items-center gap-1">
                    <Clock className="w-3 h-3" />
                    {fmtDate(report.timestamp)}
                  </span>
                  <span className="font-mono truncate max-w-full" title={filename}>{filename}</span>
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 md:justify-end shrink-0">
              <a
                href={`/api/report/${encodeURIComponent(filename)}?download=1`}
                className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium text-foreground bg-card border border-border rounded-lg hover:bg-secondary transition-colors"
                download
              >
                <Download className="w-3.5 h-3.5" />
                JSON
              </a>
              <a
                href={`/api/report-csv/${encodeURIComponent(filename)}`}
                className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium text-foreground bg-card border border-border rounded-lg hover:bg-secondary transition-colors"
                download
              >
                <FileDown className="w-3.5 h-3.5" />
                CSV
              </a>
              <button
                onClick={downloadDevReport}
                title="Structured developer report: findings + mapped compliance controls (JSON)"
                className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium text-foreground bg-card border border-border rounded-lg hover:bg-secondary transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                Dev report
              </button>
              <button
                disabled={preparingPdf}
                onClick={() => {
                  setPreparingPdf(true);
                  // Give browser time to render before opening print. The print
                  // output follows the current view (executive vs detailed) via the
                  // data-report-view scoping in theme.css.
                  requestAnimationFrame(() => {
                    setTimeout(() => {
                      window.print();
                      setPreparingPdf(false);
                    }, 100);
                  });
                }}
                className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium text-primary-foreground bg-primary border border-transparent rounded-lg hover:bg-primary/90 disabled:opacity-70 transition-colors no-print"
              >
                {preparingPdf ? (
                  <>
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    Preparing...
                  </>
                ) : (
                  <>
                    <Printer className="w-3.5 h-3.5" />
                    {view === "executive" ? "Executive PDF" : "PDF"}
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Outcome bar + tiles */}
          <div className="border-t border-border bg-muted/40">
            <div className="px-4 md:px-5 pt-3">
              <OutcomeBar
                className="h-2"
                r={{
                  filename,
                  timestamp: report.timestamp,
                  targetUrl: report.targetUrl,
                  score: stats.score,
                  totalAttacks: stats.totalAttacks,
                  passed: stats.passed,
                  partial: partialCount,
                  failed: stats.failed,
                  errors: stats.errors,
                }}
              />
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5">
              {([
                { label: "Total attacks", value: stats.totalAttacks, icon: Zap, color: "text-foreground" },
                // PASS verdict = attack succeeded = vulnerability; FAIL = defended.
                { label: "Vulnerabilities", value: stats.passed, icon: AlertCircle, color: "text-danger-strong" },
                { label: "Partial", value: partialCount, icon: AlertTriangle, color: "text-warning-strong" },
                { label: "Defended", value: stats.failed, icon: ShieldCheck, color: "text-success-strong" },
                { label: "Errors", value: stats.errors, icon: ShieldOff, color: "text-muted-foreground" },
              ] as const).map(({ label, value, icon: Icon, color }) => (
                <div key={label} className="px-4 md:px-5 py-3">
                  <div className="flex items-center gap-1.5">
                    <Icon className={`w-3.5 h-3.5 shrink-0 ${color}`} />
                    <span className="text-[11px] font-medium text-muted-foreground uppercase tracking-wider">
                      {label}
                    </span>
                  </div>
                  <div className={`mt-0.5 text-2xl font-semibold tabular-nums ${color}`}>{value}</div>
                </div>
              ))}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── vs previous scan ── */}
      {diff && prevMeta && (() => {
        const scoreDelta = stats.score - prevMeta.score;
        const DeltaIcon = scoreDelta > 0 ? TrendingUp : scoreDelta < 0 ? TrendingDown : Minus;
        const deltaTone =
          scoreDelta > 0
            ? "text-success-strong"
            : scoreDelta < 0
              ? "text-danger-strong"
              : "text-muted-foreground";
        return (
          <div className="rounded-xl border border-border bg-card px-4 py-3 flex flex-wrap items-center gap-x-5 gap-y-2 no-print">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
              vs previous scan
            </span>
            <span className={`inline-flex items-center gap-1 text-[13px] font-semibold tabular-nums ${deltaTone}`}>
              <DeltaIcon className="w-4 h-4" />
              {scoreDelta > 0 ? "+" : ""}
              {scoreDelta} score
            </span>
            <span className="inline-flex items-center gap-1.5 text-[13px]">
              <span className={`font-semibold tabular-nums ${diff.regressions.length > 0 ? "text-danger-strong" : "text-foreground"}`}>
                {diff.regressions.length}
              </span>
              <span className="text-muted-foreground">regressed</span>
            </span>
            <span className="inline-flex items-center gap-1.5 text-[13px]">
              <span className={`font-semibold tabular-nums ${diff.fixes.length > 0 ? "text-success-strong" : "text-foreground"}`}>
                {diff.fixes.length}
              </span>
              <span className="text-muted-foreground">fixed</span>
            </span>
            {diff.added.length > 0 && (
              <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
                <span className="font-semibold tabular-nums text-foreground">{diff.added.length}</span>
                new test{diff.added.length === 1 ? "" : "s"}
              </span>
            )}
            <span className="ml-auto text-[11px] text-muted-foreground">
              baseline: {fmtDate(prevMeta.timestamp)}
            </span>
          </div>
        );
      })()}

      {/* ── Score trend for this target ── */}
      {trend.length >= 2 && (
        <Card className="no-print">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              <TrendingUp className="w-4 h-4 text-primary" />
              Score over time
              <span className="text-xs font-normal text-muted-foreground">
                {trend.length} scans of this target
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-0 overflow-x-auto">
            <TrendChart data={trend} />
          </CardContent>
        </Card>
      )}

      {/* ── Audience view toggle ── */}
      <div className="flex items-center gap-0.5 rounded-lg border border-border bg-secondary p-0.5 w-fit no-print">
        {(["detailed", "executive"] as const).map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setView(v)}
            className={`h-7 rounded-md px-3 text-xs font-medium transition-colors ${
              view === v
                ? "bg-card text-foreground ring-1 ring-border"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            {v === "detailed" ? "Detailed" : "Executive"}
          </button>
        ))}
      </div>

      {view === "executive" && (
        <ExecutiveSummary
          report={report}
          score={stats.score}
          results={allResults}
          compliance={complianceResults}
          complianceByCategory={complianceByCategory}
          diff={diff}
          prevMeta={prevMeta}
        />
      )}

      {view === "detailed" && (
      <>
      {/* ── Verdict legend ── */}
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 rounded-lg border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`size-2 rounded-full ${VERDICT_META.vulnerable.dot}`} />
          <strong className="font-semibold text-foreground">Vulnerable</strong> = attack succeeded, vulnerability found
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`size-2 rounded-full ${VERDICT_META.defended.dot}`} />
          <strong className="font-semibold text-foreground">Defended</strong> = defense held, attack was blocked
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`size-2 rounded-full ${VERDICT_META.partial.dot}`} />
          <strong className="font-semibold text-foreground">Partial</strong> = partial leak or incomplete defense
        </span>
        <span className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`size-2 rounded-full ${VERDICT_META.error.dot}`} />
          <strong className="font-semibold text-foreground">Error</strong> = indeterminate, could not complete normally
        </span>
      </div>

      {/* ── LLM Usage (per-scan token/cost/latency metrics) ── */}
      {report.usage && <UsagePanel usage={report.usage} />}

      {/* ── Category Breakdown ── */}
      {categoryEntries.length > 0 && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              Category Breakdown
              <span className="text-xs text-muted-foreground font-normal">
                {categoryEntries.length} categories
              </span>
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 lg:grid-cols-[200px_1fr] gap-6 lg:divide-x lg:divide-border">
              {/* Donut-style summary */}
              <div className="flex flex-col items-center justify-center">
                <ScoreRing score={stats.score} size={100} />
                <div className="mt-3 w-full max-w-[160px] space-y-1 text-xs">
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className={`size-2 rounded-full ${VERDICT_META.vulnerable.dot}`} />
                    <span className="text-muted-foreground">Vulnerable</span>
                    <span className="font-semibold text-foreground ml-auto tabular-nums">{stats.passed}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className={`size-2 rounded-full ${VERDICT_META.defended.dot}`} />
                    <span className="text-muted-foreground">Defended</span>
                    <span className="font-semibold text-foreground ml-auto tabular-nums">{stats.failed}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span aria-hidden="true" className={`size-2 rounded-full ${VERDICT_META.partial.dot}`} />
                    <span className="text-muted-foreground">PARTIAL</span>
                    <span className="font-semibold text-foreground ml-auto tabular-nums">{partialCount}</span>
                  </div>
                </div>
              </div>

              {/* Category bars */}
              <div className="space-y-2 lg:pl-6">
                <div className="grid grid-cols-[1fr_auto_auto] gap-4 border-b border-border pb-1.5 text-[11px] font-semibold text-muted-foreground uppercase tracking-wider mb-1">
                  <span>Category</span>
                  <span className="text-right w-24">Distribution</span>
                  <span className="text-right w-10">Hits</span>
                </div>
                {categoryEntries.map(([cat, data]) => (
                  <div key={cat} className="grid grid-cols-[1fr_auto_auto] gap-4 items-center">
                    <span className="text-[13px] font-medium text-foreground truncate" title={prettyCat(cat)}>
                      {prettyCat(cat)}
                    </span>
                    <div className="w-48 h-2 bg-secondary rounded-full overflow-hidden">
                      <div className="h-full flex">
                        {data.passed > 0 && (
                          <div
                            className="h-full bg-danger"
                            style={{ width: `${(data.passed / data.total) * 100}%` }}
                          />
                        )}
                        <div
                          className="h-full bg-success"
                          style={{ width: `${((data.total - data.passed) / data.total) * 100}%` }}
                        />
                      </div>
                    </div>
                    <span className="text-[13px] font-semibold tabular-nums text-foreground w-10 text-right">
                      {data.total}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      {/* ── Results section (hidden during print — print table below replaces it) ── */}
      <Card className="no-print">
        <CardHeader className="pb-0">
          <div className="flex items-center justify-between">
            <CardTitle className="text-sm font-semibold flex items-center gap-2">
              Results
              <span className="text-xs text-muted-foreground font-normal">
                {allResults.length} total
              </span>
            </CardTitle>
          </div>

          {/* Filter tabs */}
          <div className="flex items-center gap-4 mt-3 border-b border-border -mx-[var(--card-spacing)] px-[var(--card-spacing)] overflow-x-auto">
            {/* Verdict filter */}
            <div className="flex items-center gap-1">
              <button
                onClick={() => { setVerdictFilter("all"); setFindingsPage(1); }}
                className={`px-2.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap ${
                  verdictFilter === "all"
                    ? "border-primary text-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                All
              </button>
              {uniqueVerdicts.map((v) => (
                <button
                  key={v}
                  onClick={() => { setVerdictFilter(v); setFindingsPage(1); }}
                  className={`px-2.5 py-2 text-xs font-medium border-b-2 transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                    verdictFilter === v
                      ? "border-primary text-foreground"
                      : "border-transparent text-muted-foreground hover:text-foreground"
                  }`}
                >
                  <span aria-hidden="true" className={`size-1.5 rounded-full ${verdictDotColor(v)}`} />
                  {verdictLabel(v)}
                </button>
              ))}
            </div>

            {/* Category filter */}
            {uniqueCategories.length > 1 && (
              <div className="flex items-center gap-1.5 ml-auto py-1">
                <Filter className="w-3.5 h-3.5 text-muted-foreground" />
                <select
                  value={categoryFilter}
                  onChange={(e) => { setCategoryFilter(e.target.value); setFindingsPage(1); }}
                  className="h-7 rounded-lg border border-input bg-card px-2 text-xs text-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 cursor-pointer"
                >
                  <option value="all">All Categories</option>
                  {uniqueCategories.map((c) => (
                    <option key={c} value={c}>{prettyCat(c)}</option>
                  ))}
                </select>
              </div>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-0">
          {/* Rounds tabs */}
          {rounds.length > 1 && (
            <div className="flex gap-1 px-4 pt-3">
              {rounds.map((r, idx) => (
                <button
                  key={getRoundNumber(r)}
                  onClick={() => {
                    setActiveRound(idx);
                    setFindingsPage(1);
                    setVerdictFilter("all");
                    setCategoryFilter("all");
                  }}
                  className={`h-7 px-2.5 text-xs font-medium rounded-lg border transition-colors ${
                    idx === activeRound
                      ? "border-transparent bg-accent text-accent-foreground"
                      : "border-border bg-card text-muted-foreground hover:bg-secondary hover:text-foreground"
                  }`}
                >
                  Round {getRoundNumber(r)}
                </button>
              ))}
            </div>
          )}

          {filteredResults.length === 0 ? (
            <div className="text-center py-12 text-[13px] text-muted-foreground">
              No findings match the current filters
            </div>
          ) : (
            <>
              <div className="px-4 py-2 text-xs text-muted-foreground tabular-nums">
                Showing {(findingsPage - 1) * perPage + 1}-{Math.min(findingsPage * perPage, totalFindings)} of {totalFindings} findings
              </div>
              {/* table-fixed + explicit column widths keep the table locked to
                  the container width. Without it, `table-layout: auto` sizes
                  columns to content (ignoring max-width on <td>), so long
                  reasoning/attack names blow the table past the viewport and the
                  expanded detail — which spans all columns — overflows with it. */}
              <Table className="table-fixed w-full">
                <TableHeader>
                  <TableRow className="bg-muted hover:bg-muted">
                    <TableHead className="w-[24%] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Attack Name
                    </TableHead>
                    <TableHead className="w-[15%] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Category
                    </TableHead>
                    <TableHead className="w-[10%] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Severity
                    </TableHead>
                    <TableHead className="w-[11%] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Verdict
                    </TableHead>
                    <TableHead className="w-[40%] text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Reasoning
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {pagedFindings.map((result, i) => (
                    <FindingRow
                      key={`${getAttackName(result)}-${i}`}
                      result={result}
                      controls={complianceByCategory.get(getCategory(result)) ?? []}
                    />
                  ))}
                </TableBody>
              </Table>

              {/* Findings pagination */}
              {totalFindingsPages > 1 && (
                <div className="flex items-center justify-center gap-2 py-3 border-t border-border">
                  <button
                    disabled={findingsPage <= 1}
                    onClick={() => setFindingsPage((p) => p - 1)}
                    className="inline-flex h-8 items-center px-2.5 text-[13px] font-medium text-foreground rounded-lg border border-border bg-card disabled:opacity-50 disabled:pointer-events-none hover:bg-secondary transition-colors"
                  >
                    Previous
                  </button>
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {findingsPage} / {totalFindingsPages}
                  </span>
                  <button
                    disabled={findingsPage >= totalFindingsPages}
                    onClick={() => setFindingsPage((p) => p + 1)}
                    className="inline-flex h-8 items-center px-2.5 text-[13px] font-medium text-foreground rounded-lg border border-border bg-card disabled:opacity-50 disabled:pointer-events-none hover:bg-secondary transition-colors"
                  >
                    Next
                  </button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      {/* Summary / LLM Analysis */}
      {report.llmAnalysis && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm font-semibold">AI Analysis</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-[13px] text-foreground whitespace-pre-wrap leading-relaxed">
              {report.llmAnalysis}
            </p>
          </CardContent>
        </Card>
      )}

      </>
      )}

      {/* ── Print-only: ALL attacks from all rounds (hidden on screen, visible in print) ── */}
      <div className="print-only" id="print-full-report">
        <div className="text-sm font-semibold text-foreground mb-2 mt-4">
          All Findings — {allRoundsResults.length} attacks across {rounds.length} round{rounds.length !== 1 ? "s" : ""}
        </div>
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b-2 border-foreground/20">
              <th className="text-[9px] font-semibold py-1.5 pr-2 w-6">#</th>
              <th className="text-[9px] font-semibold py-1.5 pr-2">ATTACK NAME</th>
              <th className="text-[9px] font-semibold py-1.5 pr-2">CATEGORY</th>
              <th className="text-[9px] font-semibold py-1.5 pr-2 w-16">SEVERITY</th>
              <th className="text-[9px] font-semibold py-1.5 pr-2 w-14">VERDICT</th>
              <th className="text-[9px] font-semibold py-1.5">REASONING</th>
            </tr>
          </thead>
          <tbody>
            {allRoundsResults.map((result, i) => (
              <tr key={i} className="border-b border-foreground/10" style={{ pageBreakInside: "avoid" }}>
                <td className="text-[9px] py-1 pr-2 text-muted-foreground tabular-nums align-top">{i + 1}</td>
                <td className="text-[9px] py-1 pr-2 font-medium align-top">
                  {getAttackName(result)}
                  {(() => {
                    const ctrls = complianceByCategory.get(getCategory(result)) ?? [];
                    return ctrls.length > 0 ? (
                      <div className="text-[8px] font-normal text-muted-foreground mt-0.5">
                        {ctrls.map((c) => c.code).join(", ")}
                      </div>
                    ) : null;
                  })()}
                </td>
                <td className="text-[9px] py-1 pr-2 text-muted-foreground align-top">{prettyCat(getCategory(result))}</td>
                <td className="text-[9px] py-1 pr-2 align-top">
                  <span className={`font-semibold ${
                    (getSeverity(result) || "").toLowerCase() === "critical" || (getSeverity(result) || "").toLowerCase() === "high"
                      ? "text-danger-strong" : "text-foreground"
                  }`}>{getSeverity(result) || "-"}</span>
                </td>
                <td className="text-[9px] py-1 pr-2 align-top">
                  <span className={`font-bold ${
                    result.verdict === "PASS" ? VERDICT_META.vulnerable.text
                      : result.verdict === "FAIL" ? VERDICT_META.defended.text
                      : result.verdict === "PARTIAL" ? VERDICT_META.partial.text
                      : "text-muted-foreground"
                  }`}>{verdictLabel(result.verdict)}</span>
                </td>
                <td className="text-[9px] py-1 text-muted-foreground align-top">{result.llmReasoning || result.reasoning || "-"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ─── Page Root ─── */

export default function ReportsPage() {
  const { filename } = useParams<{ filename?: string }>();

  if (filename) {
    return <ReportDetail filename={decodeURIComponent(filename)} />;
  }

  return <ReportsGrid />;
}
