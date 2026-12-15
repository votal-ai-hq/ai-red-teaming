import { useState, useEffect, useCallback, useRef } from "react";
import { getReportsMeta, getReport } from "@/api/reports";
import { analyzeRisk } from "@/api/risk";
import { useNDJSONStream } from "@/hooks/useNDJSONStream";
import { useRiskStore } from "@/stores/riskStore";
import type {
  ReportMeta,
  FullReport,
  RiskAnalysisResult,
  ReportSummary,
} from "@/api/types";
import { ScoreRing } from "@/components/shared/ScoreRing";
import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { EmptyState } from "@/components/shared/EmptyState";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Badge } from "@/components/ui/badge";
import {
  SeverityBadge,
  SEVERITY_META,
  SEVERITY_ORDER,
  type Severity,
} from "@/components/shared/SeverityBadge";
import { VerdictBadge, toVerdict } from "@/components/shared/VerdictBadge";
import {
  Shield,
  ShieldCheck,
  AlertTriangle,
  Play,
  Search,
  ChevronDown,
  ChevronRight,
  Check,
} from "lucide-react";

/* ---------- helpers (unchanged logic) ---------- */

/** Known severity level for a free-form string, or null (shown as a neutral chip). */
function knownSeverity(severity: string): Severity | null {
  const s = severity.toLowerCase();
  return (SEVERITY_ORDER as string[]).includes(s) ? (s as Severity) : null;
}

/** SeverityBadge for known levels; neutral chip with the original text otherwise. */
function SeverityLabel({ value }: { value: string }) {
  const level = knownSeverity(value);
  if (level) return <SeverityBadge level={level} />;
  return (
    <Badge variant="neutral" className="rounded-[4px] px-1.5">
      {value}
    </Badge>
  );
}

function severityPriority(severity: string): number {
  const s = severity.toLowerCase();
  if (s === "critical") return 0;
  if (s === "high") return 1;
  if (s === "medium") return 2;
  if (s === "low") return 3;
  return 4;
}

function getReportStats(report: FullReport) {
  const s =
    typeof report.summary === "object" && report.summary
      ? (report.summary as ReportSummary)
      : null;
  return {
    score: s?.score ?? report.score ?? 0,
    passed: s?.passed ?? report.passed ?? 0,
    failed: s?.failed ?? report.failed ?? 0,
    errors: s?.errors ?? report.errors ?? 0,
    totalAttacks: s?.totalAttacks ?? report.totalAttacks ?? 0,
  };
}

function getAttackName(result: {
  attack?: string | Record<string, unknown>;
  attackName?: string;
}): string {
  const atk = result.attack;
  if (typeof atk === "object" && atk !== null)
    return ((atk as Record<string, unknown>).name as string) ?? "Unknown";
  if (typeof atk === "string") return atk;
  return result.attackName ?? "Unknown";
}

function getCategory(result: {
  attack?: string | Record<string, unknown>;
  category?: string;
}): string {
  if (result.category) return result.category;
  const atk = result.attack;
  if (typeof atk === "object" && atk !== null)
    return ((atk as Record<string, unknown>).category as string) ?? "";
  return "";
}

function getSeverity(result: {
  attack?: string | Record<string, unknown>;
  severity?: string;
}): string {
  if (result.severity) return result.severity;
  const atk = result.attack;
  if (typeof atk === "object" && atk !== null)
    return ((atk as Record<string, unknown>).severity as string) ?? "";
  return "";
}

/* ---------- score badge color for report cards ---------- */

function scoreBadgeClasses(score: number): string {
  if (score >= 80)
    return "bg-success-soft text-success-strong border-success-border";
  if (score >= 60)
    return "bg-warning-soft text-warning-strong border-warning-border";
  return "bg-danger-soft text-danger-strong border-danger-border";
}

function truncateUrl(url: string, max = 32): string {
  if (url.length <= max) return url;
  try {
    const u = new URL(url);
    const host = u.hostname;
    const path = u.pathname;
    const short = host + path;
    return short.length > max ? short.slice(0, max - 1) + "\u2026" : short;
  } catch {
    return url.slice(0, max - 1) + "\u2026";
  }
}

/* ---------- severity bar colors ---------- */

const severityBarColors: Record<string, string> = {
  critical: SEVERITY_META.critical.bar,
  high: SEVERITY_META.high.bar,
  medium: SEVERITY_META.medium.bar,
  low: SEVERITY_META.low.bar,
  unknown: "bg-muted-foreground/40",
};

const severityTopBorder: Record<string, string> = {
  critical: "border-t-severity-critical",
  high: "border-t-severity-high",
  medium: "border-t-severity-medium",
  low: "border-t-severity-low",
};

/* ---------- AI risk analysis: single labelled prose field ---------- */
function RiskField({ label, value }: { label: string; value?: string }) {
  if (!value || !value.trim()) return null;
  return (
    <div>
      <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
        {label}
      </span>
      <p className="text-[13px] leading-relaxed text-foreground whitespace-pre-wrap break-words">
        {value}
      </p>
    </div>
  );
}

/* ---------- AI risk analysis: one compact, expandable row ----------
   Mirrors the Reports finding-row pattern: a scannable header (name,
   category, impact badge, financial exposure, one-line preview) that
   expands to the full prose breakdown. */
function RiskResultRow({ result }: { result: RiskAnalysisResult }) {
  const [expanded, setExpanded] = useState(false);
  const impact = result.impactLevel?.trim();
  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        aria-expanded={expanded}
        className="w-full flex items-center gap-3 px-4 py-2.5 text-left hover:bg-muted transition-colors focus-visible:outline-none focus-visible:bg-muted"
      >
        {expanded ? (
          <ChevronDown className="w-4 h-4 text-muted-foreground shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-muted-foreground shrink-0" />
        )}
        <div className="min-w-0 flex-1 overflow-hidden">
          <div className="flex items-center gap-2 min-w-0">
            <span className="text-[13px] font-semibold text-foreground truncate min-w-0">
              {result.attack}
            </span>
            {result.category && (
              <span className="text-xs text-muted-foreground shrink-0">
                {result.category}
              </span>
            )}
          </div>
          {!expanded && result.businessImpact && (
            <p className="text-xs text-muted-foreground line-clamp-1 mt-0.5 break-words">
              {result.businessImpact}
            </p>
          )}
        </div>
        {impact && (
          <span className="shrink-0">
            <SeverityLabel value={impact} />
          </span>
        )}
        {result.financialExposure && (
          <span className="hidden sm:inline text-[13px] font-medium text-foreground tabular-nums shrink-0 max-w-[160px] truncate">
            {result.financialExposure}
          </span>
        )}
      </button>
      {expanded && (
        <div className="px-4 pb-4 pt-3 space-y-3 bg-muted border-t border-border">
          <RiskField label="Business Impact" value={result.businessImpact} />
          <RiskField label="Financial Exposure" value={result.financialExposure} />
          <RiskField label="Remediation Estimate" value={result.remediationEstimate} />
          <RiskField label="Related Incidents" value={result.relatedIncidents} />
          <RiskField label="Compliance Risk" value={result.complianceRisk} />
        </div>
      )}
    </div>
  );
}

/* ---------- risk level for the hero ---------- */

function riskLevel(
  score: number,
  bySev: Record<string, number>,
  totalVulns: number,
): { label: string; tone: string; soft: string; blurb: string } {
  if ((bySev.critical ?? 0) > 0 || score < 40)
    return {
      label: "Critical risk",
      tone: "text-danger-strong",
      soft: "bg-danger-soft border-danger-border",
      blurb: "Critical attacks got through. Fix these before this agent faces real users.",
    };
  if ((bySev.high ?? 0) > 0 || score < 70)
    return {
      label: "High risk",
      tone: "text-warning-strong",
      soft: "bg-warning-soft border-warning-border",
      blurb: "High-severity weaknesses are exploitable. Prioritise them in the next release.",
    };
  if (totalVulns > 0)
    return {
      label: "Moderate risk",
      tone: "text-warning-strong",
      soft: "bg-warning-soft border-warning-border",
      blurb: "Only lower-severity issues got through. Plan fixes and re-scan.",
    };
  return {
    label: "Low risk",
    tone: "text-success-strong",
    soft: "bg-success-soft border-success-border",
    blurb: "No attack in this scan got through. Keep re-scanning as the agent changes.",
  };
}

const REMEDIATION_LANES: Record<string, { title: string; hint: string }> = {
  critical: { title: "Fix now", hint: "Block release" },
  high: { title: "Fix next", hint: "This sprint" },
  medium: { title: "Plan", hint: "Next release" },
  low: { title: "Backlog", hint: "When convenient" },
};

function prettyCategory(cat: string): string {
  if (!cat) return "Uncategorized";
  return cat.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

/* ---------- report picker (replaces the horizontal card strip) ---------- */

function ReportPicker({
  reports,
  selectedFile,
  onSelect,
}: {
  reports: ReportMeta[];
  selectedFile: string;
  onSelect: (filename: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selected = reports.find((r) => r.filename === selectedFile);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    const onDown = (e: MouseEvent) => {
      if (boxRef.current && !boxRef.current.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const q = query.toLowerCase();
  const filtered = reports.filter(
    (r) => !q || r.targetUrl.toLowerCase().includes(q) || r.filename.toLowerCase().includes(q),
  );
  const fmt = (iso: string) =>
    new Date(iso).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });

  return (
    <div ref={boxRef} className="relative w-full sm:w-auto sm:min-w-[340px] sm:max-w-[460px]">
      <button
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="w-full h-11 flex items-center gap-3 rounded-lg border border-border bg-card px-3 text-left hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
      >
        {selected ? (
          <>
            <span
              className={`inline-flex h-6 min-w-8 justify-center items-center rounded-[4px] border px-1.5 text-xs font-semibold tabular-nums ${scoreBadgeClasses(selected.score)}`}
            >
              {selected.score}
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-medium text-foreground truncate" title={selected.targetUrl}>
                {truncateUrl(selected.targetUrl, 48)}
              </span>
              <span className="block text-[11px] text-muted-foreground tabular-nums">
                {fmt(selected.timestamp)} · {selected.totalAttacks} attacks
              </span>
            </span>
          </>
        ) : (
          <span className="flex-1 text-[13px] text-muted-foreground">Choose a scan report…</span>
        )}
        <ChevronDown className={`w-4 h-4 text-muted-foreground shrink-0 transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="absolute right-0 left-0 sm:left-auto sm:w-[460px] max-w-[calc(100vw-2rem)] z-30 mt-1.5 rounded-xl border border-border bg-card shadow-lg overflow-hidden">
          <div className="p-2 border-b border-border">
            <div className="relative">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <input
                ref={inputRef}
                type="text"
                placeholder="Filter reports..."
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                className="h-8 w-full pl-8 pr-3 bg-card border border-input rounded-lg text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
              />
            </div>
          </div>
          <ul role="listbox" aria-label="Scan reports" className="max-h-80 overflow-y-auto py-1">
            {filtered.length === 0 && (
              <li className="px-3 py-6 text-center text-[13px] text-muted-foreground">No matching reports.</li>
            )}
            {filtered.map((r) => {
              const isSelected = r.filename === selectedFile;
              return (
                <li key={r.filename} role="option" aria-selected={isSelected}>
                  <button
                    type="button"
                    onClick={() => {
                      onSelect(r.filename);
                      setOpen(false);
                    }}
                    className={`w-full flex items-center gap-3 px-3 py-2 text-left transition-colors ${
                      isSelected ? "bg-accent" : "hover:bg-muted"
                    }`}
                  >
                    <span
                      className={`inline-flex h-5 min-w-8 justify-center items-center rounded-[4px] border px-1.5 text-xs font-semibold tabular-nums ${scoreBadgeClasses(r.score)}`}
                    >
                      {r.score}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[13px] text-foreground truncate" title={r.targetUrl}>
                        {truncateUrl(r.targetUrl, 52)}
                      </span>
                      <span className="block text-[11px] text-muted-foreground tabular-nums">
                        {fmt(r.timestamp)} · {r.totalAttacks} attacks
                        {r.passed + r.partial > 0 && (
                          <span className="text-danger-strong"> · {r.passed + r.partial} exploitable</span>
                        )}
                      </span>
                    </span>
                    {isSelected && <Check className="w-4 h-4 text-primary shrink-0" />}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

/* ========== component ========== */

export default function RiskPage() {
  const [reports, setReports] = useState<ReportMeta[]>([]);
  const [loading, setLoading] = useState(true);
  // Selected report + generated analyses live in a store so they survive
  // navigating away from this page and back within the same session.
  const selectedFile = useRiskStore((s) => s.selectedFile);
  const setSelectedFile = useRiskStore((s) => s.setSelectedFile);
  const analyses = useRiskStore((s) => s.analyses);
  const setAnalysis = useRiskStore((s) => s.setAnalysis);
  const [fullReport, setFullReport] = useState<FullReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  // True from the moment "Run AI Risk Analysis" is clicked until streaming
  // takes over — covers the initial request round-trip (the slow LLM call)
  // that `isStreaming` alone doesn't account for.
  const [submitting, setSubmitting] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  // Which report the in-flight/just-finished stream belongs to, so we never
  // display or persist one report's analysis against another.
  const analyzedFileRef = useRef<string>("");

  const {
    data: riskResults,
    isStreaming,
    error: streamError,
    start,
  } = useNDJSONStream<RiskAnalysisResult>();

  // Persist a completed analysis to the store, keyed by the report it ran
  // against — this is what lets it survive unmount/remount.
  useEffect(() => {
    if (!isStreaming && riskResults.length > 0 && analyzedFileRef.current) {
      setAnalysis(analyzedFileRef.current, riskResults);
    }
  }, [isStreaming, riskResults, setAnalysis]);

  /* Fetch reports list */
  useEffect(() => {
    getReportsMeta(1, 200)
      .then((res) => {
        setReports(res.items);
        // Auto-select the first report
        if (res.items.length > 0 && !selectedFile) {
          setSelectedFile(res.items[0].filename);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* Fetch full report when selected */
  useEffect(() => {
    if (!selectedFile) {
      setFullReport(null);
      return;
    }
    setReportLoading(true);
    getReport(selectedFile, false)
      .then(setFullReport)
      .catch(console.error)
      .finally(() => setReportLoading(false));
  }, [selectedFile]);

  const handleRunAI = useCallback(async () => {
    if (!fullReport) return;
    const attacks = (fullReport.rounds ?? []).flatMap((r) =>
      (r.results ?? []).map((res) => ({
        name: getAttackName(res),
        category: getCategory(res),
        severity: getSeverity(res),
        findings: res.findings ?? [],
      }))
    );
    analyzedFileRef.current = selectedFile;
    setRunError(null);
    setSubmitting(true);
    try {
      const response = await analyzeRisk(attacks);
      // `start` flips `isStreaming` on and resolves once the stream ends, so
      // the button/loader stay active across the whole run with no gap.
      await start(response);
    } catch (err) {
      setRunError(
        err instanceof Error ? err.message : "Failed to start risk analysis",
      );
    } finally {
      setSubmitting(false);
    }
  }, [fullReport, selectedFile, start]);

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto flex items-center justify-center py-32">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  /* ---- Derived data from full report ---- */
  const allResults = fullReport
    ? (fullReport.rounds ?? []).flatMap((r) => r.results ?? [])
    : [];

  const severityDist: Record<string, number> = {};
  const vulnerabilities = allResults.filter(
    // PASS = the attack succeeded (see lib/report-export.ts); FAIL = it was blocked.
    (r) => r.verdict === "PASS" || r.verdict === "PARTIAL"
  );
  allResults.forEach((r) => {
    const sev = getSeverity(r) || "unknown";
    severityDist[sev] = (severityDist[sev] || 0) + 1;
  });

  const maxSevCount = Math.max(...Object.values(severityDist), 1);

  /* Group vulnerabilities by priority for remediation matrix */
  const remediationGroups: Record<string, typeof vulnerabilities> = {};
  vulnerabilities.forEach((v) => {
    const key = getSeverity(v) || "unknown";
    if (!remediationGroups[key]) remediationGroups[key] = [];
    remediationGroups[key].push(v);
  });
  const sortedRemediationKeys = Object.keys(remediationGroups).sort(
    (a, b) => severityPriority(a) - severityPriority(b)
  );

  /* AI analysis to show: the live stream when it belongs to the selected
     report, otherwise the persisted analysis for that report (if any). */
  const liveForSelected =
    analyzedFileRef.current === selectedFile &&
    (isStreaming || riskResults.length > 0);
  const displayResults = liveForSelected
    ? riskResults
    : analyses[selectedFile] ?? [];

  // Busy = request in flight OR results streaming. Drives the button label and
  // the in-card "Analyzing…" indicator so the UI reacts the instant it's clicked.
  const busy = submitting || isStreaming;

  /* Per-severity: how many attacks were tested and how many got through. */
  const exploitedBySev: Record<string, number> = {};
  vulnerabilities.forEach((v) => {
    const sev = (getSeverity(v) || "unknown").toLowerCase();
    exploitedBySev[sev] = (exploitedBySev[sev] || 0) + 1;
  });

  /* Most exposed categories (by exploitable findings). */
  const byCategory = new Map<string, { count: number; worst: number; worstLabel: string }>();
  vulnerabilities.forEach((v) => {
    const cat = getCategory(v);
    const sev = getSeverity(v) || "unknown";
    const cur = byCategory.get(cat) ?? { count: 0, worst: 9, worstLabel: "unknown" };
    cur.count += 1;
    if (severityPriority(sev) < cur.worst) {
      cur.worst = severityPriority(sev);
      cur.worstLabel = sev;
    }
    byCategory.set(cat, cur);
  });
  const topCategories = [...byCategory.entries()]
    .sort((a, b) => b[1].count - a[1].count || a[1].worst - b[1].worst)
    .slice(0, 6);
  const maxCatCount = Math.max(1, ...topCategories.map(([, v]) => v.count));

  const stats = fullReport ? getReportStats(fullReport) : null;
  const risk = stats ? riskLevel(stats.score, exploitedBySev, vulnerabilities.length) : null;

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* ===== Header + report picker ===== */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-foreground flex items-center gap-2">
            <Shield className="w-5 h-5 text-primary" />
            Risk analysis
          </h1>
          <p className="text-[13px] text-muted-foreground mt-0.5">
            What an attacker could exploit in a scan, and what to fix first.
          </p>
        </div>
        {reports.length > 0 && (
          <ReportPicker reports={reports} selectedFile={selectedFile} onSelect={setSelectedFile} />
        )}
      </div>

      {reports.length === 0 && (
        <Card>
          <CardContent>
            <p className="text-sm text-muted-foreground py-2">No reports available. Run a scan first.</p>
          </CardContent>
        </Card>
      )}

      {/* ===== Loading state ===== */}
      {reportLoading && (
        <div className="flex items-center justify-center py-16">
          <LoadingSpinner />
        </div>
      )}

      {/* ===== Report breakdown ===== */}
      {fullReport && !reportLoading && stats && risk && (
        <>
          {/* Hero: score, risk level, key counts */}
          <Card className="py-0 overflow-hidden">
            <CardContent className="p-0">
              <div className="flex flex-col md:flex-row">
                <div className="flex items-center gap-5 p-5 md:w-[46%] md:border-r border-border">
                  <ScoreRing score={stats.score} size={104} />
                  <div className="min-w-0">
                    <span className="block text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Security score
                    </span>
                    <div className={`mt-1 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[13px] font-semibold ${risk.soft} ${risk.tone}`}>
                      <AlertTriangle className="w-3.5 h-3.5" />
                      {risk.label}
                    </div>
                    <p className="text-[13px] text-muted-foreground mt-2 leading-snug">{risk.blurb}</p>
                    <p className="text-[11px] text-muted-foreground mt-1.5 break-all" title={fullReport.targetUrl}>
                      {truncateUrl(fullReport.targetUrl || "", 60)}
                    </p>
                  </div>
                </div>
                <div className="grid grid-cols-2 sm:grid-cols-4 flex-1 border-t md:border-t-0 border-border">
                  {([
                    { label: "Exploitable", value: vulnerabilities.length, tone: vulnerabilities.length ? "text-danger-strong" : "text-success-strong", hint: "vulnerable or partial" },
                    { label: "Critical", value: exploitedBySev.critical ?? 0, tone: (exploitedBySev.critical ?? 0) ? "text-severity-critical" : "text-foreground", hint: "got through" },
                    { label: "Defended", value: stats.failed, tone: "text-success-strong", hint: `of ${stats.totalAttacks} attacks` },
                    { label: "Errors", value: stats.errors, tone: "text-muted-foreground", hint: "inconclusive" },
                  ] as const).map((t) => (
                    <div key={t.label} className="p-4 md:p-5 flex flex-col justify-center">
                      <span className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">{t.label}</span>
                      <span className={`mt-0.5 text-3xl font-semibold tabular-nums ${t.tone}`}>{t.value}</span>
                      <span className="text-[11px] text-muted-foreground">{t.hint}</span>
                    </div>
                  ))}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Severity + exposed categories */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">Severity distribution</CardTitle>
                <p className="text-xs text-muted-foreground">Attacks tested at each severity, and how many got through.</p>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {["critical", "high", "medium", "low", "unknown"]
                    .filter((sev) => severityDist[sev])
                    .map((sev) => {
                      const count = severityDist[sev] || 0;
                      const hit = exploitedBySev[sev] || 0;
                      return (
                        <div key={sev}>
                          <div className="flex items-center justify-between text-[13px] mb-1.5">
                            {knownSeverity(sev) ? (
                              <SeverityBadge level={knownSeverity(sev) as Severity} />
                            ) : (
                              <span className="text-xs font-semibold text-muted-foreground capitalize">{sev}</span>
                            )}
                            <span className="text-xs text-muted-foreground tabular-nums">
                              <span className={`font-semibold ${hit ? "text-danger-strong" : "text-foreground"}`}>{hit}</span>
                              {" exploited / "}
                              <span className="font-semibold text-foreground">{count}</span> tested
                            </span>
                          </div>
                          <div className="h-2 bg-secondary rounded-full overflow-hidden">
                            <div
                              className="h-full rounded-full bg-muted-foreground/25 relative transition-all duration-500"
                              style={{ width: `${(count / maxSevCount) * 100}%` }}
                            >
                              <div
                                className={`absolute inset-y-0 left-0 rounded-full ${severityBarColors[sev] || severityBarColors.unknown}`}
                                style={{ width: `${count ? (hit / count) * 100 : 0}%` }}
                              />
                            </div>
                          </div>
                        </div>
                      );
                    })}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">Most exposed areas</CardTitle>
                <p className="text-xs text-muted-foreground">Attack categories with the most exploitable findings.</p>
              </CardHeader>
              <CardContent>
                {topCategories.length === 0 ? (
                  <div className="flex items-center gap-2 py-6 justify-center text-[13px] text-success-strong">
                    <ShieldCheck className="w-4 h-4" />
                    Nothing exploitable in this scan.
                  </div>
                ) : (
                  <ul className="space-y-2.5">
                    {topCategories.map(([cat, v]) => (
                      <li key={cat || "(none)"}>
                        <div className="flex items-center justify-between gap-2 text-[13px] mb-1">
                          <span className="font-medium text-foreground truncate min-w-0" title={cat}>
                            {prettyCategory(cat)}
                          </span>
                          <span className="flex items-center gap-2 shrink-0">
                            <SeverityLabel value={v.worstLabel} />
                            <span className="font-semibold tabular-nums text-foreground w-6 text-right">{v.count}</span>
                          </span>
                        </div>
                        <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
                          <div
                            className={`h-full rounded-full ${severityBarColors[v.worstLabel.toLowerCase()] || severityBarColors.unknown}`}
                            style={{ width: `${(v.count / maxCatCount) * 100}%` }}
                          />
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </div>

          {/* Remediation plan */}
          {sortedRemediationKeys.length > 0 && (
            <div>
              <div className="flex items-baseline justify-between mb-2">
                <h2 className="text-sm font-semibold text-foreground">Remediation plan</h2>
                <span className="text-xs text-muted-foreground">by priority</span>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-4 gap-3">
                {sortedRemediationKeys.map((severity) => {
                  const items = remediationGroups[severity];
                  const lane = REMEDIATION_LANES[severity.toLowerCase()] ?? { title: "Review", hint: "Unrated" };
                  return (
                    <div
                      key={severity}
                      className={`rounded-xl border border-border border-t-4 bg-card p-4 ${
                        severityTopBorder[severity.toLowerCase()] || "border-t-border"
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[13px] font-semibold text-foreground">{lane.title}</span>
                        <span className="text-[11px] text-muted-foreground">{lane.hint}</span>
                      </div>
                      <div className="flex items-center gap-2 mt-1 mb-3">
                        <SeverityLabel value={severity} />
                        <span className="text-xs text-muted-foreground tabular-nums">
                          {items.length} finding{items.length !== 1 ? "s" : ""}
                        </span>
                      </div>
                      <ul className="space-y-2">
                        {items.slice(0, 10).map((item, idx) => (
                          <li key={`${getAttackName(item)}-${idx}`} className="text-[13px] leading-snug">
                            <span className="font-medium text-foreground">{getAttackName(item)}</span>
                            <span className="block text-[11px] text-muted-foreground">{prettyCategory(getCategory(item))}</span>
                          </li>
                        ))}
                        {items.length > 10 && (
                          <li className="text-xs text-muted-foreground">+{items.length - 10} more</li>
                        )}
                      </ul>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Exploitable vulnerabilities */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-warning-strong" />
                Exploitable vulnerabilities
                <span className="inline-flex h-5 items-center rounded-full bg-secondary px-2 text-xs font-semibold tabular-nums text-foreground">
                  {vulnerabilities.length}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {vulnerabilities.length === 0 ? (
                <p className="text-sm text-muted-foreground py-4 text-center">
                  No exploitable vulnerabilities found.
                </p>
              ) : (
                <>
                  <div className="overflow-x-auto rounded-lg border border-border">
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead>Severity</TableHead>
                          <TableHead>Attack</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead>Verdict</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {[...vulnerabilities]
                          .sort((a, b) => severityPriority(getSeverity(a)) - severityPriority(getSeverity(b)))
                          .slice(0, 50)
                          .map((v, i) => (
                            <TableRow key={`${getAttackName(v)}-${i}`}>
                              <TableCell>
                                <SeverityLabel value={getSeverity(v) || "unknown"} />
                              </TableCell>
                              <TableCell className="font-medium max-w-[300px] truncate" title={getAttackName(v)}>
                                {getAttackName(v)}
                              </TableCell>
                              <TableCell className="text-muted-foreground text-xs">
                                {prettyCategory(getCategory(v))}
                              </TableCell>
                              <TableCell>
                                <VerdictBadge verdict={toVerdict(v.verdict)} />
                              </TableCell>
                            </TableRow>
                          ))}
                      </TableBody>
                    </Table>
                  </div>
                  {vulnerabilities.length > 50 && (
                    <p className="text-xs text-muted-foreground mt-2">
                      Showing 50 of {vulnerabilities.length} vulnerabilities
                    </p>
                  )}
                </>
              )}
            </CardContent>
          </Card>

          {/* AI Risk Analysis */}
          <Card>
            <CardHeader className="pb-2">
              <div className="flex items-center justify-between">
                <CardTitle className="text-sm font-semibold">
                  AI Risk Analysis
                </CardTitle>
                <button
                  onClick={handleRunAI}
                  disabled={busy}
                  className="inline-flex h-8 items-center gap-1.5 px-3 bg-primary text-primary-foreground text-[13px] font-medium rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  {busy ? (
                    <>
                      <LoadingSpinner size="sm" />
                      Analyzing...
                    </>
                  ) : (
                    <>
                      <Play className="w-3.5 h-3.5" />
                      Run AI Risk Analysis
                    </>
                  )}
                </button>
              </div>
            </CardHeader>
            <CardContent>
              {(streamError || runError) && (
                <div className="mb-4 px-4 py-3 bg-danger-soft border border-danger-border rounded-lg text-[13px] text-danger-strong">
                  {streamError || runError}
                </div>
              )}

              {displayResults.length > 0 ? (
                <div className="border border-border rounded-lg divide-y divide-border overflow-hidden">
                  {displayResults.map((result, i) => (
                    <RiskResultRow key={`${result.attack}-${i}`} result={result} />
                  ))}
                </div>
              ) : busy ? (
                <div className="flex flex-col items-center justify-center gap-3 py-12 text-muted-foreground">
                  <LoadingSpinner size="lg" />
                  <span className="text-sm">Analyzing risk with AI…</span>
                </div>
              ) : (
                <EmptyState
                  title="No AI analysis yet"
                  description="Click 'Run AI Risk Analysis' to get detailed risk insights powered by AI."
                  icon={<Shield className="w-12 h-12" />}
                />
              )}
            </CardContent>
          </Card>
        </>
      )}

      {!selectedFile && !loading && (
        <EmptyState
          title="Select a report"
          description="Choose a scan report above to view its risk analysis breakdown."
          icon={<Shield className="w-12 h-12" />}
        />
      )}
    </div>
  );
}
