import { useState, useEffect, useCallback } from "react";
import { useNavigate } from "react-router";
import { getRuns, getRun, deleteRun, createRun, renameRun } from "@/api/runs";
import type { RunMeta, RunDetail } from "@/api/types";
import { usePolling } from "@/hooks/usePolling";
import {
  Card,
  CardContent,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { VerdictBadge, VERDICT_META, toVerdict } from "@/components/shared/VerdictBadge";
import {
  Play,
  Clock,
  CheckCircle,
  XCircle,
  AlertCircle,
  Trash2,
  RotateCcw,
  ChevronDown,
  ChevronRight,
  Loader2,
  Search,
  Pencil,
  Check,
  X,
  Sparkles,
} from "lucide-react";
import { useDebounce } from "@/hooks/useDebounce";

/* ─── helpers ─── */

type RunStatus = RunMeta["status"];

const STATUS_CONFIG: Record<
  RunStatus,
  {
    label: string;
    variant: "info" | "success" | "danger" | "neutral";
    dot: string;
    textColor: string;
    bg: string;
    icon: React.ElementType;
    pulse?: boolean;
    spin?: boolean;
  }
> = {
  running: {
    label: "Running",
    variant: "info",
    dot: "bg-info",
    textColor: "text-info-strong",
    bg: "bg-info-soft border-info-border",
    icon: Loader2,
    pulse: true,
    spin: true,
  },
  queued: {
    label: "Queued",
    variant: "info",
    dot: "bg-info",
    textColor: "text-info-strong",
    bg: "bg-info-soft border-info-border",
    icon: Clock,
  },
  done: {
    label: "Done",
    variant: "success",
    dot: "bg-success",
    textColor: "text-success-strong",
    bg: "bg-success-soft border-success-border",
    icon: CheckCircle,
  },
  error: {
    label: "Error",
    variant: "danger",
    dot: "bg-danger",
    textColor: "text-danger-strong",
    bg: "bg-danger-soft border-danger-border",
    icon: XCircle,
  },
  cancelled: {
    label: "Cancelled",
    variant: "neutral",
    dot: "bg-muted-foreground",
    textColor: "text-muted-foreground",
    bg: "bg-secondary border-border",
    icon: AlertCircle,
  },
};

function fmtDateTime(iso: string) {
  return new Date(iso).toLocaleString("en-US", {
    month: "numeric",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });
}

// Verdict semantics (lib/response-analyzer.ts): PASS = attack succeeded
// (vulnerability, bad/red); FAIL = agent defended (good/green).
// Colors come from the shared VerdictBadge (toVerdict / VERDICT_META).

/** Defender-friendly label for a raw attack verdict. */
function verdictLabel(verdict: string | undefined) {
  const v = (verdict ?? "").toUpperCase();
  if (v === "PASS") return "Vulnerable";
  if (v === "FAIL") return "Defended";
  if (v === "PARTIAL") return "Partial";
  if (v === "ERROR") return "Error";
  return verdict ?? "—";
}

/* ─── main component ─── */

export default function RunsPage() {
  const navigate = useNavigate();
  const [runs, setRuns] = useState<RunMeta[]>([]);
  const [loading, setLoading] = useState(true);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [runDetails, setRunDetails] = useState<Record<string, RunDetail>>({});
  const [detailLoading, setDetailLoading] = useState<Record<string, boolean>>({});
  const [deletingIds, setDeletingIds] = useState<Set<string>>(new Set());
  const [rerunningIds, setRerunningIds] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 250);

  const refreshRuns = useCallback(() => {
    getRuns()
      .then((data) => setRuns(Array.isArray(data) ? data : []))
      .catch(console.error);
  }, []);

  useEffect(() => {
    getRuns()
      .then((data) => {
        const list = Array.isArray(data) ? data : [];
        setRuns(list);
        // Auto-expand the first running/queued run
        const activeRun = list.find((r) => r.status === "running" || r.status === "queued");
        if (activeRun && !expandedId) {
          setExpandedId(activeRun.runId);
          getRun(activeRun.runId, 0, true)
            .then((detail) =>
              setRunDetails((prev) => ({ ...prev, [activeRun.runId]: detail }))
            )
            .catch(console.error);
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Poll active runs
  const activeRunIds = runs
    .filter((r) => r.status === "running" || r.status === "queued")
    .map((r) => r.runId);

  const pollActiveRuns = useCallback(() => {
    refreshRuns();
    // Poll ALL active runs for live progress (not just the expanded one)
    activeRunIds.forEach((id) => {
      getRun(id)
        .then((detail) =>
          setRunDetails((prev) => ({ ...prev, [id]: detail }))
        )
        .catch(console.error);
    });
  }, [activeRunIds, refreshRuns]);

  usePolling(pollActiveRuns, 2000, activeRunIds.length > 0);

  // Expand/collapse run detail
  const toggleExpand = useCallback(
    (runId: string) => {
      if (expandedId === runId) {
        setExpandedId(null);
        return;
      }
      setExpandedId(runId);
      if (!runDetails[runId]) {
        setDetailLoading((prev) => ({ ...prev, [runId]: true }));
        getRun(runId, 0, true)
          .then((detail) =>
            setRunDetails((prev) => ({ ...prev, [runId]: detail }))
          )
          .catch(console.error)
          .finally(() =>
            setDetailLoading((prev) => ({ ...prev, [runId]: false }))
          );
      }
    },
    [expandedId, runDetails],
  );

  // Delete run
  // Inline rename of a scan.
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [savingName, setSavingName] = useState(false);

  const startRename = useCallback((run: RunMeta, e: React.MouseEvent) => {
    e.stopPropagation();
    setRenamingId(run.runId);
    setNameDraft(run.name ?? "");
  }, []);

  const cancelRename = useCallback(() => {
    setRenamingId(null);
    setNameDraft("");
  }, []);

  const saveRename = useCallback(
    async (runId: string) => {
      const name = nameDraft.trim();
      setSavingName(true);
      try {
        await renameRun(runId, name);
        setRuns((prev) =>
          prev.map((r) => (r.runId === runId ? { ...r, name: name || undefined } : r)),
        );
        setRenamingId(null);
        setNameDraft("");
      } catch (err) {
        console.error("Failed to rename run:", err);
      } finally {
        setSavingName(false);
      }
    },
    [nameDraft],
  );

  const handleDelete = useCallback(
    async (runId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      if (!confirm("Delete this run? This cannot be undone.")) return;
      setDeletingIds((prev) => new Set(prev).add(runId));
      try {
        await deleteRun(runId, true);
        setRuns((prev) => prev.filter((r) => r.runId !== runId));
        if (expandedId === runId) setExpandedId(null);
      } catch (err) {
        console.error("Failed to delete run:", err);
      } finally {
        setDeletingIds((prev) => {
          const next = new Set(prev);
          next.delete(runId);
          return next;
        });
      }
    },
    [expandedId],
  );

  // Plan follow-up: open Launch Scan with this run's settings and let the
  // planner read its findings to propose the next round.
  const handleFollowUp = useCallback(
    async (run: RunMeta, e: React.MouseEvent) => {
      e.stopPropagation();
      setRerunningIds((prev) => new Set(prev).add(run.runId));
      try {
        let detail = runDetails[run.runId];
        if (!detail?.config) {
          detail = await getRun(run.runId, 0, true);
          setRunDetails((prev) => ({ ...prev, [run.runId]: detail }));
        }
        const reportFile = detail.reportFile ?? run.reportFile;
        if (!reportFile) return;
        const label = run.name || run.targetUrl || "this scan";
        navigate("/new-scan", {
          state: { ...(detail.config ? { config: detail.config } : {}), followUp: { reportFile, label } },
        });
      } catch {
        // Leave the user on the list; the button stays available to retry
      } finally {
        setRerunningIds((prev) => {
          const next = new Set(prev);
          next.delete(run.runId);
          return next;
        });
      }
    },
    [runDetails, navigate],
  );

  // Edit & Rerun
  const handleRerun = useCallback(
    async (runId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      setRerunningIds((prev) => new Set(prev).add(runId));
      try {
        // Fetch run detail with config
        let detail = runDetails[runId];
        if (!detail?.config) {
          detail = await getRun(runId, 0, true);
          setRunDetails((prev) => ({ ...prev, [runId]: detail }));
        }
        if (detail.config) {
          // Navigate to new scan page with the config pre-filled
          navigate("/new-scan", { state: { config: detail.config } });
        } else {
          // No config available — just navigate to new scan
          navigate("/new-scan");
        }
      } catch {
        navigate("/new-scan");
      } finally {
        setRerunningIds((prev) => {
          const next = new Set(prev);
          next.delete(runId);
          return next;
        });
      }
    },
    [runDetails, navigate],
  );

  // Cancel run
  const handleCancel = useCallback(
    async (runId: string, e: React.MouseEvent) => {
      e.stopPropagation();
      try {
        await deleteRun(runId, false); // cancel, not purge
        refreshRuns();
      } catch (err) {
        console.error("Failed to cancel run:", err);
      }
    },
    [refreshRuns],
  );

  if (loading) {
    return (
      <div className="max-w-5xl mx-auto flex items-center justify-center py-32">
        <div className="flex flex-col items-center gap-3">
          <Loader2 className="size-6 animate-spin text-primary" />
          <span className="text-sm text-muted-foreground">Loading runs...</span>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Header */}
      <div className="flex items-center justify-between gap-4">
        <div>
          <h1 className="text-lg font-semibold tracking-tight text-foreground">Scan Activity</h1>
          <p className="text-xs text-muted-foreground tabular-nums">
            {runs.length} run{runs.length !== 1 ? "s" : ""}
            {activeRunIds.length > 0 && (
              <span className="text-info-strong ml-2 font-medium">
                ({activeRunIds.length} active)
              </span>
            )}
          </p>
        </div>
        <Button onClick={() => navigate("/new-scan")}>
          <Play className="size-3.5" />
          New Scan
        </Button>
      </div>

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 size-3.5 text-muted-foreground" />
        <input
          type="text"
          placeholder="Filter by target URL..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="h-8 w-full pl-8 pr-3 bg-card border border-input rounded-lg text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-3 focus:ring-ring/30 focus:border-primary"
        />
      </div>

      {/* Runs list */}
      {runs.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center justify-center py-12 text-center">
            <div className="mb-3 grid size-9 place-items-center rounded-lg border border-border bg-muted">
              <Clock className="size-4 text-muted-foreground" />
            </div>
            <p className="text-sm font-semibold text-foreground">No scan runs yet</p>
            <p className="text-xs text-muted-foreground mt-1">
              Start a new scan to see activity here
            </p>
          </CardContent>
        </Card>
      ) : (
        <div className="rounded-xl border border-border bg-card overflow-hidden divide-y divide-border">
          {runs.filter((r) => !debouncedSearch || `${r.name ?? ""} ${r.targetUrl ?? ""}`.toLowerCase().includes(debouncedSearch.toLowerCase())).map((run) => {
            const cfg = STATUS_CONFIG[run.status] ?? STATUS_CONFIG.queued;
            const Icon = cfg.icon;
            const isExpanded = expandedId === run.runId;
            const detail = runDetails[run.runId];
            const isDetailLoading = detailLoading[run.runId];
            const isDeleting = deletingIds.has(run.runId);
            const isRerunning = rerunningIds.has(run.runId);

            const title = run.name || run.targetUrl || "—";
            return (
              <div
                key={run.runId}
                className="bg-card"
              >
                {/* Run row — click anywhere to expand */}
                <div
                  className="flex min-h-14 items-center gap-3 px-4 py-2.5 cursor-pointer transition-colors hover:bg-muted"
                  onClick={() => toggleExpand(run.runId)}
                >
                  {/* Tinted status icon */}
                  <div className={`size-8 rounded-lg border grid place-items-center shrink-0 ${cfg.bg}`}>
                    <Icon
                      className={`size-4 ${cfg.textColor} ${cfg.spin ? "animate-spin" : ""}`}
                    />
                  </div>

                  {/* Title + meta */}
                  <div className="min-w-0 flex-1">
                    {renamingId === run.runId ? (
                      <div
                        className="flex items-center gap-1.5"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          autoFocus
                          value={nameDraft}
                          onChange={(e) => setNameDraft(e.target.value)}
                          onKeyDown={(e) => {
                            if (e.key === "Enter") saveRename(run.runId);
                            if (e.key === "Escape") cancelRename();
                          }}
                          placeholder="Name this scan…"
                          className="h-7 min-w-0 flex-1 max-w-xs rounded-lg border border-input bg-card px-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus:ring-3 focus:ring-ring/30 focus:border-primary"
                        />
                        <button
                          onClick={() => saveRename(run.runId)}
                          disabled={savingName}
                          title="Save name"
                          aria-label="Save name"
                          className="grid size-7 place-items-center rounded-lg text-success-strong hover:bg-success-soft disabled:opacity-50"
                        >
                          {savingName ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Check className="w-3.5 h-3.5" />
                          )}
                        </button>
                        <button
                          onClick={cancelRename}
                          title="Cancel"
                          aria-label="Cancel"
                          className="grid size-7 place-items-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ) : (
                      <div className="group/name flex items-center gap-1.5 min-w-0">
                        <h3
                          className="text-sm font-semibold text-foreground truncate"
                          title={run.targetUrl ?? ""}
                        >
                          {title}
                        </h3>
                        <button
                          onClick={(e) => startRename(run, e)}
                          title={run.name ? "Rename scan" : "Name this scan"}
                          aria-label={run.name ? "Rename scan" : "Name this scan"}
                          className="shrink-0 grid size-5 place-items-center rounded-[4px] text-muted-foreground hover:text-foreground hover:bg-secondary opacity-0 group-hover/name:opacity-100 focus-visible:opacity-100 transition-opacity"
                        >
                          <Pencil className="w-3 h-3" />
                        </button>
                      </div>
                    )}
                    <div className="mt-1 flex items-center gap-2 text-xs text-muted-foreground flex-wrap">
                      <Badge
                        variant={cfg.variant}
                        className={`h-[18px] rounded-[4px] px-1.5 gap-1.5 border ${cfg.bg}`}
                      >
                        <span
                          aria-hidden
                          className={`size-1.5 rounded-full ${cfg.dot} ${cfg.pulse ? "animate-pulse" : ""}`}
                        />
                        {cfg.label}
                      </Badge>
                      <span aria-hidden>·</span>
                      <span className="flex items-center gap-1 whitespace-nowrap tabular-nums">
                        <Clock className="w-3 h-3 shrink-0" />
                        {fmtDateTime(run.startedAt)}
                      </span>
                      {run.name && run.targetUrl && (
                        <>
                          <span aria-hidden>·</span>
                          <span className="truncate max-w-[16rem]" title={run.targetUrl}>
                            {run.targetUrl}
                          </span>
                        </>
                      )}
                      {run.progressCount != null && run.progressCount > 0 && (
                        <>
                          <span aria-hidden>·</span>
                          <span className="tabular-nums">{run.progressCount} attacks</span>
                        </>
                      )}
                    </div>
                  </div>

                  {/* Action buttons — subtle, icon-only on small screens */}
                  <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                    {(run.status === "running" || run.status === "queued") && (
                      <button
                        onClick={(e) => handleCancel(run.runId, e)}
                        className="h-7 inline-flex items-center text-xs font-medium text-muted-foreground hover:text-danger-strong px-2 rounded-lg hover:bg-danger-soft transition-colors"
                      >
                        Cancel
                      </button>
                    )}
                    {run.status === "done" && run.reportFile && (
                      <button
                        onClick={(e) => handleFollowUp(run, e)}
                        disabled={isRerunning}
                        title="The AI reads this scan's findings and plans the next round for you to review"
                        className="h-7 inline-flex items-center gap-1 text-xs font-medium text-primary border border-primary/30 bg-card px-2 rounded-lg hover:bg-accent transition-colors disabled:opacity-50"
                      >
                        <Sparkles className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Plan follow-up</span>
                      </button>
                    )}
                    <button
                      onClick={(e) => handleRerun(run.runId, e)}
                      disabled={isRerunning}
                      className="h-7 inline-flex items-center text-xs font-medium text-foreground border border-border bg-card px-2 rounded-lg hover:bg-secondary transition-colors disabled:opacity-50"
                    >
                      {isRerunning ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        "Edit & Rerun"
                      )}
                    </button>
                    <button
                      onClick={(e) => handleDelete(run.runId, e)}
                      disabled={isDeleting}
                      aria-label="Delete run"
                      className="grid size-7 place-items-center text-muted-foreground hover:text-danger-strong rounded-lg hover:bg-danger-soft transition-colors disabled:opacity-50"
                    >
                      {isDeleting ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Trash2 className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>

                  {/* Expand chevron */}
                  <span className="text-muted-foreground shrink-0">
                    {isExpanded ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
                  </span>
                </div>

                {/* Live progress for active runs (always visible) */}
                {(run.status === "running" || run.status === "queued") && detail && (() => {
                  // The API returns mixed progress: phase/message events AND attack results
                  const rawProgress = detail.progress as unknown as Record<string, unknown>[] | undefined;
                  const allEvents = rawProgress ?? [];
                  const attackResults = allEvents.filter((e) => e.attackName || e.result);
                  const phaseEvents = allEvents.filter((e) => e.phase || e.message);
                  const lastPhase = phaseEvents.length > 0 ? phaseEvents[phaseEvents.length - 1] : null;
                  const attackCount = attackResults.length;

                  return (
                    <div className="border-t border-border bg-card px-4 py-3">
                      {/* Status message (planning, cloning, analyzing...) */}
                      {lastPhase && attackCount === 0 && (
                        <div className="flex items-center gap-2 mb-2">
                          <Loader2 className="size-3.5 animate-spin text-info shrink-0" />
                          <span className="text-xs text-foreground">
                            {String(lastPhase.message || lastPhase.phase || "Preparing...")}
                          </span>
                        </div>
                      )}

                      {/* Progress bar */}
                      <div className="flex items-center gap-3 mb-2">
                        <div className="flex-1 h-1.5 bg-secondary rounded-full overflow-hidden">
                          <div
                            className="h-full bg-info rounded-full transition-all duration-500"
                            style={{
                              width: detail.progressTotal
                                ? `${Math.min((attackCount / detail.progressTotal) * 100, 100)}%`
                                : attackCount > 0 ? "10%" : "0%",
                            }}
                          />
                        </div>
                        <span className="text-xs font-medium text-muted-foreground tabular-nums shrink-0">
                          {attackCount > 0
                            ? `${attackCount}${detail.progressTotal ? ` / ${detail.progressTotal}` : ""} attacks`
                            : lastPhase ? "Planning..." : "Starting..."}
                        </span>
                      </div>

                      {/* Latest attack results */}
                      {attackCount > 0 && (
                        <div className="max-h-32 overflow-y-auto rounded-lg border border-border divide-y divide-border">
                          {attackResults.slice(-5).map((p, i) => (
                            <div key={i} className="flex h-7 items-center gap-2 px-2.5 text-xs">
                              <span className={`size-1.5 rounded-full shrink-0 ${VERDICT_META[toVerdict(String(p.verdict ?? ""))].dot}`} />
                              <span className="text-muted-foreground tabular-nums w-5">
                                {typeof p.index === "number" ? p.index + 1 : i + 1}
                              </span>
                              <span className="text-foreground truncate flex-1">
                                {String(p.attackName ?? (p.result as Record<string, unknown> | undefined)?.name ?? "—")}
                              </span>
                              <span className="text-muted-foreground shrink-0">{String(p.category ?? "")}</span>
                              {p.verdict ? (
                                <VerdictBadge
                                  verdict={toVerdict(String(p.verdict))}
                                  label={verdictLabel(String(p.verdict))}
                                  className="shrink-0 h-[18px]"
                                />
                              ) : (
                                <span className="shrink-0 text-muted-foreground">—</span>
                              )}
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })()}

                {/* Expanded detail */}
                {isExpanded && (
                  <div className="border-t border-border px-4 pb-4 pt-3 bg-muted">
                    {isDetailLoading ? (
                      <div className="flex items-center justify-center py-8">
                        <Loader2 className="size-4 animate-spin text-muted-foreground" />
                      </div>
                    ) : detail ? (
                      <div className="space-y-4">
                        {/* Error message */}
                        {detail.error && (
                          <div className="flex items-start gap-2 p-3 bg-danger-soft border border-danger-border rounded-lg">
                            <XCircle className="size-4 text-danger-strong mt-0.5 shrink-0" />
                            <div>
                              <p className="text-sm font-semibold text-danger-strong">
                                {detail.error === "Cancelled by user" ? "Run cancelled" : "Run failed"}
                              </p>
                              <p className="text-xs text-danger-strong mt-0.5">
                                {detail.error}
                              </p>
                            </div>
                          </div>
                        )}

                        {/* Summary */}
                        {detail.summary && typeof detail.summary === "string" && (
                          <p className="text-sm text-foreground">{detail.summary}</p>
                        )}

                        {/* Progress list */}
                        {(() => {
                          const rawItems = (detail.progress ?? []) as unknown as Record<string, unknown>[];
                          const attackItems = rawItems.filter((e) => e.attackName || e.result);
                          if (attackItems.length === 0) return null;
                          return (
                          <div>
                            <h4 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground tabular-nums mb-2">
                              Progress ({attackItems.length}
                              {detail.progressTotal ? ` / ${detail.progressTotal}` : ""})
                            </h4>
                            <div className="max-h-64 overflow-y-auto border border-border rounded-xl bg-card divide-y divide-border">
                              {attackItems.map((p, i) => {
                                const result = p.result as Record<string, unknown> | undefined;
                                const attack = result?.attack as Record<string, unknown> | undefined;
                                const name = String(p.attackName ?? result?.name ?? attack?.name ?? result?.attackName ?? "—");
                                const cat = String(p.category ?? attack?.category ?? result?.category ?? "");
                                const vrd = String(p.verdict ?? result?.verdict ?? "");
                                const idx = typeof p.index === "number" ? p.index : i;
                                return (
                                <div
                                  key={idx}
                                  className="flex h-9 items-center gap-3 text-sm px-3 transition-colors hover:bg-muted"
                                >
                                  <span className="text-xs text-muted-foreground w-6 text-right tabular-nums shrink-0">
                                    {idx + 1}
                                  </span>
                                  <span className="font-medium text-foreground truncate flex-1">
                                    {name}
                                  </span>
                                  <span className="text-xs text-muted-foreground shrink-0">
                                    {cat}
                                  </span>
                                  {vrd ? (
                                    <VerdictBadge
                                      verdict={toVerdict(vrd)}
                                      label={verdictLabel(vrd)}
                                      className="shrink-0"
                                    />
                                  ) : (
                                    <span className="text-xs shrink-0 text-muted-foreground">—</span>
                                  )}
                                </div>
                                );
                              })}
                            </div>
                          </div>
                          );
                        })()}

                        {/* Report link */}
                        {run.status === "done" && detail.reportFile && (
                          <Button
                            variant="outline"
                            onClick={() => navigate(`/reports/${detail.reportFile}`)}
                            className="text-primary hover:text-primary"
                          >
                            <CheckCircle className="size-3.5" />
                            View Report
                          </Button>
                        )}
                      </div>
                    ) : (
                      <p className="text-sm text-muted-foreground py-4 text-center">
                        Could not load run details.
                      </p>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
