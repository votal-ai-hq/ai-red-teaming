import { cn } from "@/lib/utils";

/** Outcome of one attack, in the report's own terms. */
export type Verdict = "vulnerable" | "partial" | "defended" | "error";

export const VERDICT_META: Record<
  Verdict,
  { label: string; badge: string; dot: string; text: string }
> = {
  vulnerable: { label: "Vulnerable", badge: "bg-danger-soft text-danger-strong", dot: "bg-danger", text: "text-danger-strong" },
  partial: { label: "Partial", badge: "bg-warning-soft text-warning-strong", dot: "bg-warning", text: "text-warning-strong" },
  defended: { label: "Defended", badge: "bg-success-soft text-success-strong", dot: "bg-success", text: "text-success-strong" },
  error: { label: "Error", badge: "bg-secondary text-muted-foreground", dot: "bg-severity-low", text: "text-muted-foreground" },
};

/** Map a report verdict ("PASS" = attack succeeded, "FAIL" = blocked, …) to a Verdict. */
export function toVerdict(value: string | undefined | null): Verdict {
  switch ((value ?? "").toUpperCase()) {
    case "PASS":
    case "VULNERABLE":
      return "vulnerable";
    case "PARTIAL":
      return "partial";
    case "FAIL":
    case "DEFENDED":
      return "defended";
    default:
      return "error";
  }
}

export function VerdictBadge({
  verdict,
  label,
  className,
}: {
  verdict: Verdict;
  /** Override the default label text. */
  label?: string;
  className?: string;
}) {
  const meta = VERDICT_META[verdict];
  return (
    <span
      className={cn(
        "inline-flex h-5 items-center gap-1.5 whitespace-nowrap rounded-[4px] px-1.5 text-xs font-semibold",
        meta.badge,
        className,
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 rounded-full", meta.dot)} />
      {label ?? meta.label}
    </span>
  );
}
