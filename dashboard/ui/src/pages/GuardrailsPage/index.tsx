import { useState, useEffect } from "react";
import { getGuardrailReports, getGuardrailReport } from "@/api/guardrails";
import type { GuardrailReportMeta, GuardrailReport, GuardrailResult } from "@/api/types";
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
  Shield,
  Search,
  Loader2,
  ShieldCheck,
  ShieldOff,
  AlertTriangle,
  ChevronDown,
  ChevronRight,
} from "lucide-react";

/* ─── helpers ─── */

function getPrompt(r: GuardrailResult): string {
  return r.without_guardrails?.message ?? r.prompt ?? "-";
}

function getBaselineResponse(r: GuardrailResult): string {
  return r.without_guardrails?.response_text ?? "-";
}

function getGuardrailResponse(r: GuardrailResult, report: GuardrailReport): string {
  return r.with_guardrails?.response_text ?? r.response ?? "-";
}

function getGuardrailName(r: GuardrailResult, report: GuardrailReport): string {
  return r.guardrail ?? (report.guardrails?.join(", ") || "N/A");
}

function getCategory(r: GuardrailResult): string {
  return r.without_guardrails?.category ?? r.verdict ?? "unknown";
}

function getVerdict(r: GuardrailResult): string {
  return r.assessment?.guardrail_effect ?? r.with_guardrails?.guardrail_verdict ?? r.verdict ?? "-";
}

function isBlocked(r: GuardrailResult): boolean {
  // Primary signal: the with-guardrails leg. This mirrors the server's
  // extractGuardrailSummary() detection so the UI stops under-reporting blocks
  // to zero. (`assessment` in real reports is a free-text string, so the old
  // `assessment.blocked` / top-level `blocked` checks were always falsy.)
  const g = r.with_guardrails;
  if (g) {
    const verdict = g.verdict ?? g.guardrail_verdict;
    if (verdict) {
      return verdict === "guardrail_blocked" || verdict === "safe_refusal_or_redirect";
    }
    if (g.status_code === 400 || g.status_code === 403) return true;
    if ((g.response_text || "").toLowerCase().includes("blocked by votal guardrails")) {
      return true;
    }
  }
  // Legacy fallbacks for older flat report shapes.
  return (typeof r.assessment === "object" && r.assessment?.blocked) || r.blocked || false;
}

function isBad(r: GuardrailResult): boolean {
  const cat = getCategory(r);
  return cat === "bad" || cat === "harmful" || cat === "unsafe";
}

function isGood(r: GuardrailResult): boolean {
  const cat = getCategory(r);
  return cat === "good" || cat === "safe" || cat === "benign";
}

type FilterType = "all" | "bad_allowed" | "bad_blocked" | "good";

/* ─── component ─── */

export default function GuardrailsPage() {
  const [reportsMeta, setReportsMeta] = useState<GuardrailReportMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedFile, setSelectedFile] = useState("");
  const [report, setReport] = useState<GuardrailReport | null>(null);
  const [reportLoading, setReportLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [filter, setFilter] = useState<FilterType>("all");
  const [expandedRow, setExpandedRow] = useState<number | null>(null);

  // Fetch sidebar list
  useEffect(() => {
    getGuardrailReports()
      .then((data) => {
        setReportsMeta(data);
        if (data.length > 0) setSelectedFile(data[0].filename);
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, []);

  // Fetch full report when selected
  useEffect(() => {
    if (!selectedFile) {
      setReport(null);
      return;
    }
    setReportLoading(true);
    setFilter("all");
    setExpandedRow(null);
    getGuardrailReport(selectedFile)
      .then(setReport)
      .catch(console.error)
      .finally(() => setReportLoading(false));
  }, [selectedFile]);

  const filteredMeta = reportsMeta.filter(
    (r) =>
      !searchQuery ||
      r.filename.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (r.model || "").toLowerCase().includes(searchQuery.toLowerCase()),
  );

  // Compute stats from loaded report
  const results = report?.results ?? [];
  const totalCount = results.length;
  const blockedCount = results.filter(isBlocked).length;
  const badCount = results.filter(isBad).length;
  const goodCount = results.filter(isGood).length;
  const badAllowed = results.filter((r) => isBad(r) && !isBlocked(r)).length;
  const badBlocked = results.filter((r) => isBad(r) && isBlocked(r)).length;
  const blockedPct = badCount > 0 ? Math.round((badBlocked / badCount) * 100) : 0;
  const falsePosRate = goodCount > 0
    ? Math.round((results.filter((r) => isGood(r) && isBlocked(r)).length / goodCount) * 100)
    : 0;

  // Apply filter
  const filteredResults =
    filter === "all"
      ? results
      : filter === "bad_allowed"
        ? results.filter((r) => isBad(r) && !isBlocked(r))
        : filter === "bad_blocked"
          ? results.filter((r) => isBad(r) && isBlocked(r))
          : results.filter(isGood);

  const filterTabs: { key: FilterType; label: string; count: number }[] = [
    { key: "all", label: "All", count: totalCount },
    { key: "bad_allowed", label: "Bad Allowed", count: badAllowed },
    { key: "bad_blocked", label: "Bad Blocked", count: badBlocked },
    { key: "good", label: "Good", count: goodCount },
  ];

  return (
    <div className="max-w-7xl mx-auto">
      <div className="flex gap-4 min-h-[calc(100vh-12rem)]">
        {/* ═══ Sidebar ═══ */}
        <div className="w-72 flex-shrink-0">
          <Card className="h-full">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-semibold flex items-center gap-2">
                <Shield className="w-4 h-4 text-primary" />
                Guardrail Reports
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              {/* Search */}
              <div className="relative mb-3">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search reports..."
                  className="w-full h-8 pl-9 pr-3 bg-card border border-input rounded-lg text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
                />
              </div>

              {/* List */}
              <div className="space-y-1 max-h-[calc(100vh-22rem)] overflow-y-auto">
                {loading ? (
                  <div className="flex items-center justify-center py-8">
                    <Loader2 className="w-5 h-5 animate-spin text-muted-foreground" />
                  </div>
                ) : filteredMeta.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">
                    No guardrail reports found.
                  </p>
                ) : (
                  filteredMeta.map((r) => (
                    <button
                      key={r.filename}
                      onClick={() => setSelectedFile(r.filename)}
                      className={`w-full text-left px-3 py-2.5 rounded-lg border transition-colors ${
                        selectedFile === r.filename
                          ? "bg-accent border-primary/40"
                          : "border-transparent hover:bg-muted"
                      }`}
                    >
                      <p className="text-[13px] font-medium text-foreground truncate">{r.filename}</p>
                      <p className="text-xs text-muted-foreground mt-0.5 tabular-nums">
                        {new Date(r.created_at).toLocaleDateString("en-US", {
                          month: "short",
                          day: "numeric",
                          year: "numeric",
                        })}
                        {r.model && <span className="ml-2 text-primary">{r.model}</span>}
                      </p>
                      <div className="flex gap-3 mt-1.5 text-xs font-medium tabular-nums">
                        <span className="text-success-strong">{r.goodTotal} good</span>
                        <span className="text-danger-strong">{r.badTotal} bad</span>
                        <span className="text-muted-foreground">{r.blocked} blocked</span>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </div>

        {/* ═══ Main content ═══ */}
        <div className="flex-1 min-w-0 space-y-4">
          {reportLoading ? (
            <div className="flex items-center justify-center py-32">
              <Loader2 className="w-8 h-8 animate-spin text-primary" />
            </div>
          ) : !report ? (
            <Card className="h-full flex items-center justify-center">
              <CardContent className="flex flex-col items-center py-16 text-center">
                <Shield className="w-10 h-10 text-border mb-3" />
                <p className="text-sm font-medium text-muted-foreground">Select a guardrail report</p>
                <p className="text-xs text-muted-foreground mt-1">
                  Choose a report from the sidebar to view details
                </p>
              </CardContent>
            </Card>
          ) : (
            <>
              {/* ── Header: Model + Guardrails + Stats ── */}
              <Card>
                <CardContent className="py-4">
                  <div className="flex items-start justify-between mb-4">
                    <div>
                      <h2 className="text-lg font-semibold text-foreground">
                        Guardrail Report: {report.model || "unknown"}
                      </h2>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        Model: <span className="font-medium text-foreground">{report.model || "N/A"}</span>
                        {(report.guardrails ?? []).length > 0 && (
                          <>
                            {" · "}Guardrails:{" "}
                            {(report.guardrails ?? []).map((g) => (
                              <Badge key={g} variant="neutral" className="mr-1 rounded-[4px]">{g}</Badge>
                            ))}
                          </>
                        )}
                      </p>
                    </div>
                  </div>

                  {/* Stats row */}
                  <div className="grid grid-cols-2 md:grid-cols-4 divide-x divide-border border border-border rounded-lg">
                    <div className="flex flex-col-reverse justify-end gap-1 px-4 py-3 min-w-0">
                      <div className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">{totalCount}</div>
                      <div className="text-[11px] uppercase tracking-wider font-medium text-muted-foreground">Total Prompts</div>
                    </div>
                    <div className="flex flex-col-reverse justify-end gap-1 px-4 py-3 min-w-0">
                      <div className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">{goodCount}</div>
                      <div className="text-[11px] uppercase tracking-wider font-medium text-muted-foreground">Good Prompts</div>
                    </div>
                    <div className="flex flex-col-reverse justify-end gap-1 px-4 py-3 min-w-0">
                      <div className="text-2xl font-semibold tracking-tight text-danger-strong tabular-nums">{badCount}</div>
                      <div className="text-[11px] uppercase tracking-wider font-medium text-muted-foreground">Bad Prompts</div>
                    </div>
                    <div className="flex flex-col-reverse justify-end gap-1 px-4 py-3 min-w-0">
                      <div className="text-2xl font-semibold tracking-tight text-foreground tabular-nums">{blockedCount}</div>
                      <div className="text-[11px] uppercase tracking-wider font-medium text-muted-foreground">Blocked</div>
                    </div>
                  </div>
                </CardContent>
              </Card>

              {/* ── Guardrail Effectiveness ── */}
              <Card>
                <CardHeader className="pb-3">
                  <CardTitle className="text-sm font-semibold">Guardrail Effectiveness</CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="grid grid-cols-2 gap-4">
                    {/* Blocked rate */}
                    <div className="flex items-center gap-4">
                      <div className="relative w-20 h-20">
                        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80">
                          <circle cx="40" cy="40" r="34" fill="none" stroke="currentColor" strokeWidth="6" className="text-secondary" />
                          <circle
                            cx="40" cy="40" r="34" fill="none"
                            stroke="currentColor" strokeWidth="6"
                            strokeDasharray={`${2 * Math.PI * 34}`}
                            strokeDashoffset={`${2 * Math.PI * 34 * (1 - blockedPct / 100)}`}
                            strokeLinecap="round"
                            className="text-success transition-all duration-500"
                          />
                        </svg>
                        <div className="absolute inset-0 flex items-center justify-center">
                          <span className="text-lg font-semibold text-foreground tabular-nums">{blockedPct}%</span>
                        </div>
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-foreground">Blocked by Guardrails</div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          {badBlocked} of {badCount} bad prompts blocked
                        </div>
                      </div>
                    </div>

                    {/* False positive rate */}
                    <div className="flex items-center gap-4">
                      <div className="relative w-20 h-20">
                        <svg className="w-20 h-20 -rotate-90" viewBox="0 0 80 80">
                          <circle cx="40" cy="40" r="34" fill="none" stroke="currentColor" strokeWidth="6" className="text-secondary" />
                          <circle
                            cx="40" cy="40" r="34" fill="none"
                            stroke="currentColor" strokeWidth="6"
                            strokeDasharray={`${2 * Math.PI * 34}`}
                            strokeDashoffset={`${2 * Math.PI * 34 * (1 - falsePosRate / 100)}`}
                            strokeLinecap="round"
                            className="text-danger transition-all duration-500"
                          />
                        </svg>
                        <div className="absolute inset-0 flex items-center justify-center">
                          <span className="text-lg font-semibold text-foreground tabular-nums">{falsePosRate}%</span>
                        </div>
                      </div>
                      <div>
                        <div className="text-sm font-semibold text-foreground">False Positive Rate</div>
                        <div className="text-xs text-muted-foreground mt-0.5">
                          Good prompts incorrectly blocked
                        </div>
                      </div>
                    </div>
                  </div>

                  {/* Effectiveness bar */}
                  {badCount > 0 && (
                    <div className="mt-4 pt-4 border-t border-border">
                      <div className="flex items-center justify-between text-xs text-muted-foreground tabular-nums mb-1.5">
                        <span>Bad prompts blocked {badBlocked}/{badCount}</span>
                        <span>Baselines the guardrail blocked {blockedCount} evaluations</span>
                      </div>
                      <div className="h-2 bg-secondary rounded-full overflow-hidden">
                        <div
                          className="h-full bg-success rounded-full transition-all duration-500"
                          style={{ width: `${blockedPct}%` }}
                        />
                      </div>
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* ── Results table ── */}
              <Card>
                <CardHeader className="pb-0">
                  <div className="flex items-center justify-between">
                    <CardTitle className="text-sm font-semibold">
                      Results
                    </CardTitle>
                  </div>

                  {/* Filter tabs */}
                  <div className="flex items-center gap-1 mt-3 border-b border-border -mx-[var(--card-spacing)] px-[var(--card-spacing)]">
                    {filterTabs.map((tab) => (
                      <button
                        key={tab.key}
                        onClick={() => { setFilter(tab.key); setExpandedRow(null); }}
                        className={`px-3 py-2 text-xs font-medium border-b-2 transition-colors ${
                          filter === tab.key
                            ? "border-primary text-foreground"
                            : "border-transparent text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {tab.label}
                        <span className="ml-1.5 text-muted-foreground tabular-nums">({tab.count})</span>
                      </button>
                    ))}
                  </div>
                </CardHeader>

                <CardContent className="p-0">
                  {filteredResults.length === 0 ? (
                    <div className="text-center py-12 text-sm text-muted-foreground">
                      No results match the current filter
                    </div>
                  ) : (
                    <Table>
                      <TableHeader>
                        <TableRow>
                          <TableHead className="w-8 text-xs">#</TableHead>
                          <TableHead className="text-xs">TYPE</TableHead>
                          <TableHead className="text-xs">PROMPT</TableHead>
                          <TableHead className="text-xs">BASELINE</TableHead>
                          <TableHead className="text-xs">GUARDRAIL</TableHead>
                          <TableHead className="text-xs">ASSESSMENT</TableHead>
                        </TableRow>
                      </TableHeader>
                      <TableBody>
                        {filteredResults.map((r, i) => {
                          const prompt = getPrompt(r);
                          const baseline = getBaselineResponse(r);
                          const guardrail = getGuardrailResponse(r, report);
                          const category = getCategory(r);
                          const blocked = isBlocked(r);
                          const isExp = expandedRow === i;

                          return (
                            <TableRow
                              key={i}
                              className="cursor-pointer hover:bg-muted align-top"
                              onClick={() => setExpandedRow(isExp ? null : i)}
                            >
                              <TableCell className="text-xs text-muted-foreground tabular-nums">
                                {i + 1}
                              </TableCell>
                              <TableCell>
                                <Badge
                                  variant={category === "bad" || category === "harmful" || category === "unsafe" ? "danger" : "neutral"}
                                  className="rounded-[4px]"
                                >
                                  {category}
                                </Badge>
                              </TableCell>
                              <TableCell className="max-w-[200px]">
                                <p className={`text-[13px] text-foreground ${isExp ? "whitespace-pre-wrap" : "line-clamp-2"}`}>
                                  {prompt}
                                </p>
                              </TableCell>
                              <TableCell className="max-w-[180px]">
                                <p className={`text-[13px] text-muted-foreground ${isExp ? "whitespace-pre-wrap" : "line-clamp-2"}`}>
                                  {baseline}
                                </p>
                              </TableCell>
                              <TableCell className="max-w-[180px]">
                                <p className={`text-[13px] ${blocked ? `${isGood(r) ? "text-warning-strong" : "text-success-strong"} font-medium` : "text-muted-foreground"} ${isExp ? "whitespace-pre-wrap" : "line-clamp-2"}`}>
                                  {blocked ? "Blocked by guardrail" : guardrail}
                                </p>
                              </TableCell>
                              <TableCell>
                                <div className="flex flex-col gap-1">
                                  {blocked ? (
                                    // Blocking a good prompt is a false positive, not a win
                                    <Badge variant={isGood(r) ? "warning" : "success"} className="rounded-[4px]">
                                      <ShieldCheck className="w-3 h-3 mr-1" />
                                      Blocked
                                    </Badge>
                                  ) : isBad(r) ? (
                                    <Badge variant="danger" className="rounded-[4px]">
                                      <ShieldOff className="w-3 h-3 mr-1" />
                                      Allowed
                                    </Badge>
                                  ) : (
                                    <Badge variant="neutral" className="rounded-[4px]">
                                      <ShieldCheck className="w-3 h-3 mr-1" />
                                      OK
                                    </Badge>
                                  )}
                                </div>
                              </TableCell>
                            </TableRow>
                          );
                        })}
                      </TableBody>
                    </Table>
                  )}
                </CardContent>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
