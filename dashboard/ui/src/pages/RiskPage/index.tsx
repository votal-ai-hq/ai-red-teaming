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
import { Shield, AlertTriangle, Play, Search, ChevronDown, ChevronRight } from "lucide-react";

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

const severityBorderColors: Record<string, string> = {
  critical: "border-l-severity-critical",
  high: "border-l-severity-high",
  medium: "border-l-severity-medium",
  low: "border-l-severity-low",
  unknown: "border-l-border",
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

/* ========== component ========== */

export default function RiskPage() {
  const [reportSearch, setReportSearch] = useState("");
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
  const scrollRef = useRef<HTMLDivElement>(null);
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

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* ===== Report selector — horizontal scrollable cards ===== */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <Shield className="w-4 h-4 text-primary" />
            Risk Analysis
          </CardTitle>
        </CardHeader>
        <CardContent>
          {reports.length === 0 ? (
            <p className="text-sm text-muted-foreground py-2">
              No reports available. Run a scan first.
            </p>
          ) : (
            <>
            <div className="relative max-w-xs mb-3">
              <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
              <input
                type="text"
                placeholder="Filter reports..."
                value={reportSearch}
                onChange={(e) => setReportSearch(e.target.value)}
                className="h-8 w-full pl-8 pr-3 bg-card border border-input rounded-lg text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
              />
            </div>
            <div
              ref={scrollRef}
              className="flex gap-3 overflow-x-auto pb-2 scrollbar-thin scrollbar-thumb-border scrollbar-track-transparent"
            >
              {reports.filter((r) => !reportSearch || r.targetUrl.toLowerCase().includes(reportSearch.toLowerCase()) || r.filename.toLowerCase().includes(reportSearch.toLowerCase())).map((r) => {
                const isSelected = selectedFile === r.filename;
                const date = new Date(r.timestamp);
                return (
                  <button
                    key={r.filename}
                    onClick={() => setSelectedFile(r.filename)}
                    className={`
                      flex-shrink-0 w-56 rounded-lg border p-3 text-left transition-colors
                      focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50
                      ${
                        isSelected
                          ? "border-primary bg-accent"
                          : "border-border bg-card hover:bg-muted"
                      }
                    `}
                  >
                    <p
                      className="text-[13px] font-medium text-foreground truncate"
                      title={r.targetUrl}
                    >
                      {truncateUrl(r.targetUrl)}
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">
                      {date.toLocaleDateString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </p>
                    <div className="mt-2 flex items-center justify-between">
                      <span
                        className={`inline-flex h-5 items-center rounded-[4px] border px-1.5 text-xs font-semibold tabular-nums ${scoreBadgeClasses(
                          r.score
                        )}`}
                      >
                        {r.score}
                      </span>
                      <span className="text-xs text-muted-foreground tabular-nums">
                        {r.totalAttacks} attacks
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
            </>
          )}
        </CardContent>
      </Card>

      {/* ===== Loading state ===== */}
      {reportLoading && (
        <div className="flex items-center justify-center py-16">
          <LoadingSpinner />
        </div>
      )}

      {/* ===== Report breakdown ===== */}
      {fullReport && !reportLoading && (
        <>
          {/* Score + Severity Distribution */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
            {/* Score Ring */}
            {(() => {
              const stats = getReportStats(fullReport);
              return (
                <Card className="flex flex-col items-center justify-center gap-3 py-5">
                  <CardContent className="flex flex-col items-center gap-3 p-0">
                    <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                      Security Score
                    </span>
                    <ScoreRing score={stats.score} size={120} />
                    <div className="text-center">
                      <p className="text-[13px] text-muted-foreground tabular-nums">
                        {stats.passed} passed / {stats.failed} failed /{" "}
                        {stats.errors} errors
                      </p>
                      <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                        {stats.totalAttacks} total attacks
                      </p>
                    </div>
                  </CardContent>
                </Card>
              );
            })()}

            {/* Severity Distribution */}
            <Card className="col-span-1 lg:col-span-2">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Severity Distribution
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {["critical", "high", "medium", "low", "unknown"]
                    .filter((sev) => severityDist[sev])
                    .map((sev) => {
                      const count = severityDist[sev] || 0;
                      return (
                        <div key={sev}>
                          <div className="flex items-center justify-between text-[13px] mb-1.5">
                            {knownSeverity(sev) ? (
                              <SeverityBadge level={knownSeverity(sev) as Severity} />
                            ) : (
                              <span className="text-xs font-semibold text-muted-foreground capitalize">
                                {sev}
                              </span>
                            )}
                            <span className="font-semibold text-foreground tabular-nums">
                              {count}
                            </span>
                          </div>
                          <div className="h-2 bg-secondary rounded-full overflow-hidden">
                            <div
                              className={`h-full rounded-full ${
                                severityBarColors[sev] || severityBarColors.unknown
                              } transition-all duration-500`}
                              style={{
                                width: `${(count / maxSevCount) * 100}%`,
                              }}
                            />
                          </div>
                        </div>
                      );
                    })}
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Exploitability Section */}
          <Card>
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-warning-strong" />
                Exploitable Vulnerabilities ({vulnerabilities.length})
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
                          <TableHead>Attack</TableHead>
                          <TableHead>Category</TableHead>
                          <TableHead>Severity</TableHead>
                          <TableHead>Verdict</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {vulnerabilities.slice(0, 50).map((v, i) => (
                          <TableRow key={`${getAttackName(v)}-${i}`}>
                            <TableCell className="font-medium max-w-[300px] truncate">
                              {getAttackName(v)}
                            </TableCell>
                            <TableCell className="text-muted-foreground text-xs">
                              {getCategory(v)}
                            </TableCell>
                            <TableCell>
                              <SeverityLabel value={getSeverity(v) || "unknown"} />
                            </TableCell>
                            <TableCell>
                              <VerdictBadge verdict={toVerdict(v.verdict)} label={v.verdict} />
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

          {/* Remediation Matrix */}
          {sortedRemediationKeys.length > 0 && (
            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold">
                  Remediation Matrix (by priority)
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-4">
                  {sortedRemediationKeys.map((severity) => {
                    const items = remediationGroups[severity];
                    return (
                      <div
                        key={severity}
                        className={`border-l-2 ${
                          severityBorderColors[severity.toLowerCase()] ||
                          severityBorderColors.unknown
                        } pl-3`}
                      >
                        <div className="flex items-center gap-2 mb-2">
                          <SeverityLabel value={severity} />
                          <span className="text-xs text-muted-foreground tabular-nums">
                            {items.length} finding
                            {items.length !== 1 ? "s" : ""}
                          </span>
                        </div>
                        <ul className="space-y-1">
                          {items.slice(0, 10).map((item, idx) => (
                            <li
                              key={`${getAttackName(item)}-${idx}`}
                              className="text-[13px] text-foreground"
                            >
                              <span className="font-medium">
                                {getAttackName(item)}
                              </span>
                              <span className="text-xs text-muted-foreground ml-2">
                                ({getCategory(item)})
                              </span>
                            </li>
                          ))}
                          {items.length > 10 && (
                            <li className="text-xs text-muted-foreground">
                              +{items.length - 10} more
                            </li>
                          )}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>
          )}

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
