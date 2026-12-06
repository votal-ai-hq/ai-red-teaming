import { useState, useEffect, useCallback } from "react";
import { getAuditLog } from "@/api/audit";
import type { AuditEntry } from "@/api/types";
import { LoadingSpinner } from "@/components/shared/LoadingSpinner";
import { EmptyState } from "@/components/shared/EmptyState";
import { FileText, ChevronDown, Clock, Search } from "lucide-react";
import { useDebounce } from "@/hooks/useDebounce";

const cardClass =
  "bg-card border border-border rounded-xl p-4";

const ACTION_TYPES = [
  { value: "", label: "All Actions" },
  { value: "run.start", label: "Run Start" },
  { value: "run.complete", label: "Run Complete" },
  { value: "run.cancel", label: "Run Cancel" },
  { value: "report.view", label: "Report View" },
  { value: "report.delete", label: "Report Delete" },
  { value: "report.export", label: "Report Export" },
  { value: "compliance.analyze", label: "Compliance Analyze" },
  { value: "risk.analyze", label: "Risk Analyze" },
  { value: "llm_key.set", label: "LLM Key Set" },
  { value: "llm_key.delete", label: "LLM Key Removed" },
];

export default function AuditPage() {
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [actionFilter, setActionFilter] = useState("");
  const [filterOpen, setFilterOpen] = useState(false);
  const [noDatabase, setNoDatabase] = useState(false);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounce(search, 250);

  const fetchLog = useCallback(
    (action: string) => {
      setLoading(true);
      setNoDatabase(false);
      getAuditLog(200, 0, action || undefined)
        .then((res) => {
          setEntries(res.entries);
          setTotal(res.total);
        })
        .catch((err) => {
          if (err?.status === 503 || err?.message?.includes("503")) {
            setNoDatabase(true);
          } else {
            console.error(err);
          }
        })
        .finally(() => setLoading(false));
    },
    []
  );

  useEffect(() => {
    fetchLog(actionFilter);
  }, [actionFilter, fetchLog]);

  if (noDatabase) {
    return (
      <div className="max-w-7xl mx-auto">
        <div className={`${cardClass} text-center py-16`}>
          <FileText className="w-10 h-10 text-border mx-auto mb-3" />
          <h2 className="text-lg font-semibold text-foreground mb-2">
            Audit Log Unavailable
          </h2>
          <p className="text-sm text-muted-foreground max-w-md mx-auto">
            No database is configured for the audit log. Please configure a
            database connection to enable activity tracking.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-4">
      {/* Header */}
      <div className={cardClass}>
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-foreground flex items-center gap-2">
            <Clock className="w-4 h-4 text-primary" />
            Activity Log
            {!loading && (
              <span className="text-sm font-normal text-muted-foreground tabular-nums">
                ({total} entries)
              </span>
            )}
          </h2>

          {/* Action filter */}
          <div className="relative">
            <button
              onClick={() => setFilterOpen(!filterOpen)}
              className="inline-flex h-8 items-center gap-2 px-2.5 bg-card border border-border rounded-lg text-[13px] font-medium text-foreground hover:bg-muted transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span>
                {ACTION_TYPES.find((a) => a.value === actionFilter)?.label ||
                  "All Actions"}
              </span>
              <ChevronDown className="w-4 h-4 text-muted-foreground" />
            </button>
            {filterOpen && (
              <div className="absolute right-0 z-20 mt-1 w-48 bg-card border border-border rounded-lg shadow-lg overflow-hidden py-1">
                {ACTION_TYPES.map((a) => (
                  <button
                    key={a.value}
                    onClick={() => {
                      setActionFilter(a.value);
                      setFilterOpen(false);
                    }}
                    className={`w-full text-left px-3 py-1.5 text-[13px] transition-colors ${
                      actionFilter === a.value
                        ? "bg-accent font-medium text-accent-foreground"
                        : "text-foreground hover:bg-muted"
                    }`}
                  >
                    {a.label}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Search */}
      <div className="relative max-w-sm">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground" />
        <input
          type="text"
          placeholder="Search by action, resource, or user..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className="w-full h-8 pl-9 pr-3 bg-card border border-input rounded-lg text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
        />
      </div>

      {/* Table */}
      {loading ? (
        <div className="flex items-center justify-center py-16">
          <LoadingSpinner />
        </div>
      ) : entries.length === 0 ? (
        <EmptyState
          title="No audit entries"
          description={
            actionFilter
              ? "No entries found for this action type. Try a different filter."
              : "No activity has been recorded yet."
          }
          icon={<FileText className="w-12 h-12" />}
        />
      ) : (
        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead className="bg-muted">
                <tr className="border-b border-border">
                  <th className="h-8 px-3 text-left align-middle text-[11px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap">
                    Timestamp
                  </th>
                  <th className="h-8 px-3 text-left align-middle text-[11px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap">
                    Action
                  </th>
                  <th className="h-8 px-3 text-left align-middle text-[11px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap">
                    Resource Type
                  </th>
                  <th className="h-8 px-3 text-left align-middle text-[11px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap">
                    Resource ID
                  </th>
                  <th className="h-8 px-3 text-left align-middle text-[11px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap">
                    User
                  </th>
                  <th className="h-8 px-3 text-left align-middle text-[11px] font-semibold uppercase tracking-wider text-muted-foreground whitespace-nowrap">
                    Details
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {entries.filter((entry) => {
                  if (!debouncedSearch) return true;
                  const q = debouncedSearch.toLowerCase();
                  return (
                    (entry.action ?? "").toLowerCase().includes(q) ||
                    (entry.targetType ?? entry.resource_type ?? "").toLowerCase().includes(q) ||
                    (entry.targetId ?? entry.resource_id ?? "").toLowerCase().includes(q) ||
                    (entry.userId ?? entry.user_id ?? "").toLowerCase().includes(q)
                  );
                }).map((entry) => (
                  <tr
                    key={entry.id}
                    className="h-9 hover:bg-muted transition-colors"
                  >
                    <td className="px-3 py-2 text-muted-foreground whitespace-nowrap tabular-nums">
                      {new Date(entry.createdAt ?? entry.timestamp ?? "").toLocaleString("en-US", {
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </td>
                    <td className="px-3 py-2">
                      <span className="inline-flex h-5 items-center px-1.5 rounded-[4px] border border-border bg-secondary font-mono text-[11px] font-medium text-foreground whitespace-nowrap">
                        {entry.action}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-foreground">
                      {entry.targetType ?? entry.resource_type ?? "-"}
                    </td>
                    <td className="px-3 py-2 text-foreground font-mono text-xs max-w-[180px] truncate" title={entry.targetId ?? entry.resource_id ?? ""}>
                      {entry.targetId ?? entry.resource_id ?? "-"}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {entry.userId ?? entry.user_id ?? "-"}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground font-mono text-xs max-w-[200px] truncate">
                      {entry.details
                        ? JSON.stringify(entry.details)
                        : "-"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
