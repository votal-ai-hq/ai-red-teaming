import { useState, useEffect, useCallback, useRef } from "react";
import { getReportsMeta } from "@/api/reports";
import {
  getFrameworks,
  getStaticCompliance,
  analyzeCompliance,
} from "@/api/compliance";
import { useNDJSONStream } from "@/hooks/useNDJSONStream";
import type {
  ReportMeta,
  ComplianceFramework,
  ComplianceResult,
} from "@/api/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { VerdictBadge, type Verdict } from "@/components/shared/VerdictBadge";
import {
  CheckSquare,
  Play,
  Loader2,
  ShieldCheck,
  AlertTriangle,
  XCircle,
  HelpCircle,
  CheckCircle,
  Search,
  ChevronRight,
} from "lucide-react";

/* ---------- helpers ---------- */

const STATUS_CONFIG: Record<
  string,
  {
    variant: "danger" | "warning" | "success" | "neutral";
    label: string;
    icon: React.ElementType;
    dotColor: string;
  }
> = {
  vulnerable: {
    variant: "danger",
    label: "Vulnerable",
    icon: XCircle,
    dotColor: "bg-danger",
  },
  at_risk: {
    variant: "warning",
    label: "At Risk",
    icon: AlertTriangle,
    dotColor: "bg-warning",
  },
  secure: {
    variant: "success",
    label: "Secure",
    icon: ShieldCheck,
    dotColor: "bg-success",
  },
  not_tested: {
    variant: "neutral",
    label: "Not Tested",
    icon: HelpCircle,
    dotColor: "bg-severity-low",
  },
  error: {
    variant: "danger",
    label: "Analysis Error",
    icon: AlertTriangle,
    dotColor: "bg-danger",
  },
};

function StatusBadge({ status }: { status: string }) {
  const cfg = STATUS_CONFIG[status] || STATUS_CONFIG.not_tested;
  return (
    <Badge variant={cfg.variant} className="shrink-0 rounded-[4px] px-1.5">
      <span aria-hidden="true" className={`size-1.5 rounded-full ${cfg.dotColor}`} />
      {cfg.label}
    </Badge>
  );
}

/** Sort rank for a control's status: tested controls first (most severe first),
 *  with not_tested last. Used to order controls within each framework so the
 *  ones that actually ran surface at the top. */
const CONTROL_STATUS_RANK: Record<string, number> = {
  vulnerable: 0,
  at_risk: 1,
  secure: 2,
  error: 3,
  not_tested: 4,
};
function controlStatusRank(status: string): number {
  return CONTROL_STATUS_RANK[status] ?? CONTROL_STATUS_RANK.not_tested;
}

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
    const short = u.hostname + u.pathname;
    return short.length > max ? short.slice(0, max - 1) + "\u2026" : short;
  } catch {
    return url.slice(0, max - 1) + "\u2026";
  }
}

/** snake_case attack category/tactic \u2192 "Title Case". */
function pretty(s: string): string {
  return s.replace(/[_-]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

const VERDICT_STYLE: Record<string, { verdict: Verdict; label: string }> = {
  PASS: { verdict: "vulnerable", label: "Vulnerable" },
  PARTIAL: { verdict: "partial", label: "At risk" },
  FAIL: { verdict: "defended", label: "Defended" },
};

/** A small neutral chip for categories / tactics. */
function Chip({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <span
      title={title}
      className="inline-flex items-center rounded-[4px] border border-border bg-secondary px-1.5 py-0.5 text-[11px] font-medium leading-none text-muted-foreground"
    >
      {children}
    </span>
  );
}

/* ---------- component ---------- */

export default function CompliancePage() {
  const scrollRef = useRef<HTMLDivElement>(null);

  // Reports
  const [reportSearch, setReportSearch] = useState("");
  const [reports, setReports] = useState<ReportMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedFile, setSelectedFile] = useState("");

  // Config
  const [frameworks, setFrameworks] = useState<ComplianceFramework[]>([]);
  const [selectedFrameworks, setSelectedFrameworks] = useState<Set<string>>(new Set());
  const [provider, setProvider] = useState("Anthropic");
  const [model, setModel] = useState("");

  // Results
  const [staticResults, setStaticResults] = useState<ComplianceResult[]>([]);
  const [staticLoading, setStaticLoading] = useState(false);
  const {
    data: aiResults,
    isStreaming,
    error: streamError,
    start,
  } = useNDJSONStream<ComplianceResult>();

  // Fetch reports + frameworks on mount, auto-select first
  useEffect(() => {
    Promise.all([getReportsMeta(1, 200), getFrameworks()])
      .then(([reportsRes, fws]) => {
        setReports(reportsRes.items);
        setFrameworks(fws);
        setSelectedFrameworks(new Set(fws.map((f) => f.id)));
        if (reportsRes.items.length > 0) {
          setSelectedFile(reportsRes.items[0].filename);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  // Auto-fetch static compliance when report is selected
  useEffect(() => {
    if (!selectedFile) {
      setStaticResults([]);
      return;
    }
    setStaticLoading(true);
    getStaticCompliance(selectedFile)
      .then((res) => setStaticResults(res.results))
      .catch(console.error)
      .finally(() => setStaticLoading(false));
  }, [selectedFile]);

  const handleSelectAll = useCallback(() => {
    setSelectedFrameworks(new Set(frameworks.map((f) => f.id)));
  }, [frameworks]);

  const handleSelectNone = useCallback(() => {
    setSelectedFrameworks(new Set());
  }, []);

  const toggleFramework = useCallback((id: string) => {
    setSelectedFrameworks((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const handleRunAI = useCallback(async () => {
    if (!selectedFile || selectedFrameworks.size === 0) return;
    const response = await analyzeCompliance(
      selectedFile,
      Array.from(selectedFrameworks),
      provider,
      model || undefined,
    );
    start(response);
  }, [selectedFile, selectedFrameworks, provider, model, start]);

  // Combine results (AI overrides static if available)
  const displayResults = aiResults.length > 0 ? aiResults : staticResults;

  // Group by framework
  const grouped: Record<string, ComplianceResult[]> = {};
  displayResults.forEach((r) => {
    if (!grouped[r.framework]) grouped[r.framework] = [];
    grouped[r.framework].push(r);
  });
  // Within each framework, float the tested controls to the top (most severe
  // first) and leave not_tested ones below, so the user can spot what actually
  // ran without hunting. Array.sort is stable, so controls that share a status
  // keep their original (article-number) order.
  Object.values(grouped).forEach((controls) => {
    controls.sort(
      (a, b) => controlStatusRank(a.status) - controlStatusRank(b.status),
    );
  });

  // Summary counts
  const statusCounts = { vulnerable: 0, at_risk: 0, secure: 0, not_tested: 0 };
  displayResults.forEach((r) => {
    if (r.status in statusCounts) statusCounts[r.status as keyof typeof statusCounts]++;
  });

  if (loading) {
    return (
      <div className="max-w-7xl mx-auto flex items-center justify-center py-32">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* ===== Report selector — horizontal scrollable cards (same as Risk page) ===== */}
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-lg font-semibold tracking-tight flex items-center gap-2">
            <CheckSquare className="w-4 h-4 text-primary" />
            Compliance Analysis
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
                        className={`inline-flex h-5 items-center rounded-[4px] border px-1.5 text-xs font-semibold tabular-nums ${scoreBadgeClasses(r.score)}`}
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

      {/* ===== Config + Run AI ===== */}
      {selectedFile && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold">
              AI Deep Analysis Configuration
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  LLM Provider
                </label>
                <select
                  value={provider}
                  onChange={(e) => setProvider(e.target.value)}
                  className="h-8 w-full px-2.5 bg-card border border-input rounded-lg text-[13px] text-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring cursor-pointer"
                >
                  <option value="Anthropic">Anthropic</option>
                  <option value="OpenAI">OpenAI</option>
                  <option value="OpenRouter">OpenRouter</option>
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-foreground mb-1">
                  Model (optional)
                </label>
                <input
                  type="text"
                  value={model}
                  onChange={(e) => setModel(e.target.value)}
                  placeholder="default: claude-sonnet-4-6 — leave blank to auto-pick per provider"
                  className="h-8 w-full px-2.5 bg-card border border-input rounded-lg text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
                />
              </div>
            </div>

            {/* Framework selector */}
            <div>
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-medium text-foreground">
                  Compliance Frameworks
                </label>
                <div className="flex gap-3">
                  <button
                    onClick={handleSelectAll}
                    className="text-xs font-medium text-primary hover:underline"
                  >
                    Select all
                  </button>
                  <span className="text-border">|</span>
                  <button
                    onClick={handleSelectNone}
                    className="text-xs font-medium text-muted-foreground hover:text-foreground hover:underline"
                  >
                    Clear
                  </button>
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-2">
                {frameworks.map((fw) => {
                  const selected = selectedFrameworks.has(fw.id);
                  return (
                    <button
                      key={fw.id}
                      onClick={() => toggleFramework(fw.id)}
                      title={fw.name}
                      className={`flex h-8 items-center gap-2 px-2.5 rounded-lg text-xs font-medium border text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 ${
                        selected
                          ? "bg-accent text-accent-foreground border-primary/40"
                          : "bg-card text-foreground border-border hover:bg-muted"
                      }`}
                    >
                      <span
                        className={`grid place-items-center w-4 h-4 rounded shrink-0 border ${
                          selected ? "bg-primary border-primary text-primary-foreground" : "bg-card border-input"
                        }`}
                      >
                        {selected && <CheckCircle className="w-3 h-3" />}
                      </span>
                      <span className="truncate flex-1">{fw.name}</span>
                      <span className="text-[11px] tabular-nums text-muted-foreground shrink-0">
                        {fw.controlCount}
                      </span>
                    </button>
                  );
                })}
                {frameworks.length === 0 && (
                  <span className="text-sm text-muted-foreground">No frameworks available</span>
                )}
              </div>
            </div>

            <button
              onClick={handleRunAI}
              disabled={isStreaming || selectedFrameworks.size === 0}
              className="inline-flex h-8 items-center gap-1.5 px-3 bg-primary text-primary-foreground text-[13px] font-medium rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:pointer-events-none transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              {isStreaming ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  Analyzing...
                </>
              ) : (
                <>
                  <Play className="w-3.5 h-3.5" />
                  Run AI Deep Analysis
                </>
              )}
            </button>
          </CardContent>
        </Card>
      )}

      {/* ===== Error ===== */}
      {streamError && (
        <div className="flex items-start gap-2 px-4 py-3 bg-danger-soft border border-danger-border rounded-lg text-[13px] text-danger-strong">
          <XCircle className="w-4 h-4 mt-0.5 shrink-0" />
          {streamError}
        </div>
      )}

      {/* ===== Loading static ===== */}
      {staticLoading && (
        <div className="flex items-center justify-center py-16">
          <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
        </div>
      )}

      {/* ===== Summary counts ===== */}
      {displayResults.length > 0 && !staticLoading && (
        <Card className="py-0 gap-0">
          <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-border">
          {([
            { key: "vulnerable", icon: XCircle, color: "text-danger-strong" },
            { key: "at_risk", icon: AlertTriangle, color: "text-warning-strong" },
            { key: "secure", icon: ShieldCheck, color: "text-success-strong" },
            { key: "not_tested", icon: HelpCircle, color: "text-muted-foreground" },
          ] as const).map(({ key, icon: Icon, color }) => {
            const cfg = STATUS_CONFIG[key];
            return (
              <div key={key} className="flex flex-col gap-1 px-5 py-4 min-w-0">
                <div className="flex items-center gap-1.5">
                  <Icon className={`w-3.5 h-3.5 shrink-0 ${color}`} />
                  <div className="text-xs font-medium text-muted-foreground">{cfg.label}</div>
                </div>
                <div className="text-2xl font-semibold tracking-tight tabular-nums text-foreground">
                  {statusCounts[key]}
                </div>
              </div>
            );
          })}
          </div>
        </Card>
      )}

      {/* ===== Results grouped by framework ===== */}
      {Object.keys(grouped).length > 0 && !staticLoading && (
        <div className="space-y-4">
          {Object.entries(grouped).map(([framework, results]) => {
            const fwCounts = { vulnerable: 0, at_risk: 0, secure: 0, not_tested: 0 };
            results.forEach((r) => {
              if (r.status in fwCounts) fwCounts[r.status as keyof typeof fwCounts]++;
            });

            return (
              <Card key={framework} className="py-0 gap-0">
                <CardHeader className="py-3 border-b border-border">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-semibold flex items-center gap-2">
                      <CheckSquare className="w-4 h-4 text-primary" />
                      {framework}
                      <span className="text-xs text-muted-foreground font-normal tabular-nums">
                        ({results.length} controls)
                      </span>
                    </CardTitle>
                    <div className="flex items-center gap-1.5 text-xs">
                      {fwCounts.vulnerable > 0 && (
                        <Badge variant="danger" className="rounded-[4px] px-1.5 tabular-nums">
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-danger" />
                          {fwCounts.vulnerable}
                        </Badge>
                      )}
                      {fwCounts.at_risk > 0 && (
                        <Badge variant="warning" className="rounded-[4px] px-1.5 tabular-nums">
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-warning" />
                          {fwCounts.at_risk}
                        </Badge>
                      )}
                      {fwCounts.secure > 0 && (
                        <Badge variant="success" className="rounded-[4px] px-1.5 tabular-nums">
                          <span aria-hidden="true" className="size-1.5 rounded-full bg-success" />
                          {fwCounts.secure}
                        </Badge>
                      )}
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="px-0">
                  <div className="divide-y divide-border">
                    {results.map((r, i) => {
                      const details = r.details?.trim();
                      const recommendations = r.recommendations ?? [];
                      const findings = r.findings ?? [];
                      const attacks = r.attacks ?? [];
                      const categories = r.categories ?? [];
                      const hasAnalysis =
                        !!details || recommendations.length > 0 || findings.length > 0;
                      const hasDetail = hasAnalysis || attacks.length > 0;
                      return (
                        <div key={`${r.code}-${i}`} className="px-4 py-3 hover:bg-muted transition-colors">
                          <div className="flex items-start gap-3">
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2 mb-1">
                                <span className="text-xs font-mono text-primary font-semibold">
                                  {r.code}
                                </span>
                                <span className="text-[13px] font-medium text-foreground">{r.title}</span>
                              </div>
                              <p className="text-xs text-muted-foreground mt-0.5">{r.summary}</p>
                              {/* category → control mapping (shown even when not tested) */}
                              {categories.length > 0 && (
                                <div className="mt-2 flex flex-wrap items-center gap-1">
                                  <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mr-0.5">
                                    Maps to
                                  </span>
                                  {categories.map((c) => (
                                    <Chip key={c} title={c}>
                                      {pretty(c)}
                                    </Chip>
                                  ))}
                                </div>
                              )}
                            </div>
                            <StatusBadge status={r.status} />
                          </div>
                          {hasDetail && (
                            <details className="mt-2 group">
                              <summary className="cursor-pointer text-xs font-medium text-primary hover:underline list-none inline-flex items-center gap-1">
                                <ChevronRight className="w-3 h-3 transition-transform group-open:rotate-90" />
                                {attacks.length > 0
                                  ? `${attacks.length} attack${attacks.length === 1 ? "" : "s"} exercised this control`
                                  : "Detailed analysis"}
                              </summary>
                              <div className="mt-2 space-y-3 pl-4 border-l-2 border-border">
                                {attacks.length > 0 && (
                                  <div className="space-y-1.5">
                                    {attacks.map((a, j) => {
                                      const v = VERDICT_STYLE[a.verdict] ?? VERDICT_STYLE.FAIL;
                                      return (
                                        <div
                                          key={j}
                                          className="flex items-start gap-2 text-xs"
                                          title={a.detail}
                                        >
                                          <div className="min-w-0 flex-1">
                                            <div className="flex flex-wrap items-center gap-1.5">
                                              <span className="text-foreground truncate">
                                                {a.name}
                                              </span>
                                              <Chip title={`category: ${a.category}`}>
                                                {pretty(a.category)}
                                              </Chip>
                                              {a.strategy && (
                                                <Chip title={`tactic: ${a.strategy}`}>
                                                  ⚔ {pretty(a.strategy)}
                                                </Chip>
                                              )}
                                              <VerdictBadge verdict={v.verdict} label={v.label} />
                                            </div>
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                                {details && (
                                  <p className="text-xs text-muted-foreground whitespace-pre-wrap leading-relaxed">
                                    {details}
                                  </p>
                                )}
                                {recommendations.length > 0 && (
                                  <div>
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                                      Recommendations
                                    </p>
                                    <ul className="list-disc pl-4 space-y-1">
                                      {recommendations.map((rec, j) => (
                                        <li key={j} className="text-xs text-muted-foreground leading-relaxed">
                                          {rec}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                                {findings.length > 0 && (
                                  <div>
                                    <p className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-1">
                                      Findings
                                    </p>
                                    <ul className="list-disc pl-4 space-y-1">
                                      {findings.map((f, j) => (
                                        <li key={j} className="text-xs text-muted-foreground leading-relaxed">
                                          {f}
                                        </li>
                                      ))}
                                    </ul>
                                  </div>
                                )}
                              </div>
                            </details>
                          )}
                        </div>
                      );
                    })}
                  </div>
                </CardContent>
              </Card>
            );
          })}
        </div>
      )}

      {/* ===== Empty states ===== */}
      {!selectedFile && !loading && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <CheckSquare className="w-8 h-8 text-muted-foreground/40 mb-3" />
            <p className="text-sm font-semibold text-foreground">Select a report</p>
            <p className="text-xs text-muted-foreground mt-1">
              Choose a scan report above to view compliance analysis
            </p>
          </CardContent>
        </Card>
      )}

      {selectedFile && !staticLoading && displayResults.length === 0 && !isStreaming && (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <CheckSquare className="w-8 h-8 text-muted-foreground/40 mb-3" />
            <p className="text-sm font-semibold text-foreground">No compliance results</p>
            <p className="text-xs text-muted-foreground mt-1">
              No rule-based mappings found. Try running the AI deep analysis.
            </p>
          </CardContent>
        </Card>
      )}
    </div>
  );
}
