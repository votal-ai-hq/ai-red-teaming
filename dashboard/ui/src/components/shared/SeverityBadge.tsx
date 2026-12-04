import { cn } from "@/lib/utils";

export type Severity = "critical" | "high" | "medium" | "low";

export const SEVERITY_ORDER: Severity[] = ["critical", "high", "medium", "low"];

/** Token classes per severity (colors live in theme.css). */
export const SEVERITY_META: Record<
  Severity,
  { label: string; letter: string; fill: string; text: string; bar: string }
> = {
  critical: { label: "Critical", letter: "C", fill: "bg-severity-critical", text: "text-severity-critical", bar: "bg-severity-critical" },
  high: { label: "High", letter: "H", fill: "bg-severity-high", text: "text-severity-high", bar: "bg-severity-high" },
  medium: { label: "Medium", letter: "M", fill: "bg-severity-medium", text: "text-severity-medium", bar: "bg-severity-medium" },
  low: { label: "Low", letter: "L", fill: "bg-severity-low", text: "text-severity-low", bar: "bg-severity-low" },
};

/** Normalize free-form severity strings ("CRITICAL", "Medium", "info") to a Severity. */
export function toSeverity(value: string | undefined | null): Severity {
  const v = (value ?? "").toLowerCase();
  if (v === "critical" || v === "high" || v === "medium" || v === "low") return v;
  return "low";
}

/** Solid letter square (C/H/M/L), optionally followed by the label. */
export function SeverityBadge({
  level,
  showLabel = true,
  className,
}: {
  level: Severity;
  showLabel?: boolean;
  className?: string;
}) {
  const meta = SEVERITY_META[level];
  return (
    <span
      className={cn("inline-flex items-center gap-1.5 whitespace-nowrap", className)}
      title={showLabel ? undefined : meta.label}
    >
      <span
        aria-hidden={showLabel ? true : undefined}
        aria-label={showLabel ? undefined : meta.label}
        role={showLabel ? undefined : "img"}
        className={cn(
          "inline-flex size-[18px] shrink-0 items-center justify-center rounded-[4px] text-[10px] font-bold leading-none text-white",
          meta.fill,
        )}
      >
        {meta.letter}
      </span>
      {showLabel && (
        <span className={cn("text-xs font-semibold", meta.text)}>{meta.label}</span>
      )}
    </span>
  );
}
