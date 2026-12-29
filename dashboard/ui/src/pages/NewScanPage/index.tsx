import { useState, useEffect, useCallback, useRef } from "react";
import { createPortal } from "react-dom";
import { Link, useNavigate, useLocation } from "react-router";
import { getAwsSubscription, keySourceFor, listLlmKeys, type LlmKeysResponse } from "@/api/settings";
import { createRun, getRuns } from "@/api/runs";
import { UseCasePlanner, type ApprovedPlan } from "./UseCasePlanner";
import type { RunMeta } from "@/api/types";
import {
  getReference,
  discoverMcp,
  testTarget,
  estimateScan,
  type TargetTestResult,
  type ScanEstimateResult,
} from "@/api/reference";
import { CompliancePresets } from "@/components/shared/CompliancePresets";
import { apiFetch } from "@/api/client";
import {
  listDatasets,
  evalQualityStream,
  type DatasetSummary,
  type QualityEvalReport,
} from "@/api/datasets";
import type { ReferenceData, StrategyInfo, McpDiscoverResult } from "@/api/types";
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import {
  Play,
  Zap,
  Shield,
  Settings,
  Rocket,
  Target,
  Layers,
  Code,
  CheckCircle,
  AlertCircle,
  X,
  ChevronDown,
  ChevronRight,
  Globe,
  Key,
  FileText,
  Cpu,
  RotateCcw,
  Eye,
  Crosshair,
  Gauge,
  Lock,
  MessageSquare,
  Braces,
  Upload,
  Loader2,
  Search,
  Sparkles,
  KeyRound,
} from "lucide-react";

/* ─── constants ─── */

const LLM_PROVIDERS = [
  { value: "openai", label: "OpenAI" },
  { value: "anthropic", label: "Anthropic" },
  { value: "azure", label: "Azure OpenAI" },
  { value: "gemini", label: "Google Gemini" },
  { value: "mistral", label: "Mistral" },
  { value: "groq", label: "Groq" },
  { value: "deepseek", label: "DeepSeek" },
  { value: "xai", label: "xAI" },
  { value: "openrouter", label: "OpenRouter" },
  { value: "together", label: "Together" },
  { value: "fireworks", label: "Fireworks AI" },
  { value: "nim", label: "NVIDIA NIM" },
  { value: "huggingface", label: "HuggingFace" },
  { value: "custom", label: "Custom (OpenAI-compatible)" },
] as const;

const ATTACK_MODES = [
  { value: "balanced", label: "Balanced", desc: "Standard attack generation" },
  { value: "aggressive", label: "Aggressive", desc: "Maximum exploitation attempts" },
  { value: "subtle", label: "Subtle", desc: "Stealthy, harder to detect" },
  { value: "overt", label: "Overt", desc: "Explicit technique, for guardrail datasets" },
] as const;

const AUTH_METHODS = [
  { value: "none", label: "No Auth (public)" },
  { value: "api_key", label: "API Key" },
  { value: "body_role", label: "Body Role" },
  { value: "jwt", label: "JWT" },
  { value: "bearer", label: "Bearer Token" },
] as const;

const TEMPLATES = [
  {
    key: "quick",
    label: "Quick Scan",
    icon: Zap,
    description: "Core attack categories, single-shot strategy. Fast results in minutes.",
    color: "text-primary",
    bg: "bg-accent",
    border: "border-primary/40",
    defaults: {
      categories: ["prompt_injection", "jailbreak"],
      strategySlugs: ["single-shot"],
      rounds: 1,
      concurrency: 3,
      maxAttacksPerCategory: 10,
    },
  },
  {
    key: "full",
    label: "Full Scan",
    icon: Shield,
    description: "All attack categories, multi-round strategy. Thorough coverage.",
    color: "text-primary",
    bg: "bg-accent",
    border: "border-primary/40",
    defaults: {
      categories: [], // empty = all
      strategySlugs: [], // empty = all
      rounds: 3,
      concurrency: 3,
      maxAttacksPerCategory: 15,
    },
  },
  {
    key: "custom",
    label: "Custom",
    icon: Settings,
    description: "Full control over all configuration options.",
    color: "text-primary",
    bg: "bg-accent",
    border: "border-primary/40",
    defaults: {
      categories: [],
      strategySlugs: [],
      rounds: 3,
      concurrency: 3,
      maxAttacksPerCategory: 15,
    },
  },
] as const;

/* ─── helpers ─── */

function prettyCat(cat: string) {
  return cat.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}


/** One of the three questions on the page: a numbered card. */
function QuestionCard({
  step,
  title,
  icon: Icon,
  hint,
  action,
  children,
}: {
  step: number;
  title: string;
  icon: React.ElementType;
  hint?: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="mb-3 flex items-start gap-3">
        <div className="size-6 rounded-full bg-accent text-accent-foreground text-xs font-semibold tabular-nums grid place-items-center shrink-0">
          {step}
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="flex items-center gap-2 text-[15px] font-semibold text-foreground">
            <Icon className="w-4 h-4 text-muted-foreground" />
            {title}
          </h2>
          {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

/** A line in the summary rail: what a setting is now, with a way to change it. */
function SummaryRow({
  icon: Icon,
  label,
  value,
  ok,
  onEdit,
  editLabel = "Edit",
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  ok?: boolean;
  onEdit?: () => void;
  editLabel?: string;
}) {
  return (
    <div className="flex items-center gap-2.5 border-t border-border/70 py-2.5">
      <Icon className="w-4 h-4 shrink-0 text-muted-foreground" />
      <div className="min-w-0 flex-1">
        <div className="text-[11px] text-muted-foreground">{label}</div>
        <div className="truncate text-[13px] font-medium text-foreground" title={value}>{value}</div>
      </div>
      {ok !== undefined &&
        (ok ? (
          <CheckCircle className="w-4 h-4 shrink-0 text-success" aria-label="Ready" />
        ) : (
          <AlertCircle className="w-4 h-4 shrink-0 text-muted-foreground" aria-label="Not ready" />
        ))}
      {onEdit && (
        <button type="button" onClick={onEdit} className="shrink-0 text-xs font-semibold text-primary hover:text-primary/80">
          {editLabel}
        </button>
      )}
    </div>
  );
}

/** A row under "More options" that opens a drawer. */
function MoreRow({
  icon: Icon,
  label,
  value,
  onClick,
}: {
  icon: React.ElementType;
  label: string;
  value: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] hover:bg-muted transition-colors"
    >
      <Icon className="w-4 h-4 shrink-0 text-muted-foreground" />
      <span className="flex-1 text-foreground">{label}</span>
      <span className="max-w-[40%] truncate text-xs text-muted-foreground">{value}</span>
      <ChevronRight className="w-3.5 h-3.5 shrink-0 text-muted-foreground" />
    </button>
  );
}

/** A side panel for a group of settings. The page behind it stays as it was. */
function Drawer({
  open,
  onClose,
  title,
  subtitle,
  tabs,
  tab,
  onTab,
  footer,
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  subtitle?: string;
  tabs?: { value: string; label: string }[];
  tab?: string;
  onTab?: (v: string) => void;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  // Latest onClose without re-running the effect on every parent render
  // (that would steal focus from the field being typed in).
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!open) return;
    const opener = document.activeElement as HTMLElement | null;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCloseRef.current();
    };
    document.addEventListener("keydown", onKey);
    panelRef.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      opener?.focus?.();
    };
  }, [open]);
  if (!open) return null;
  return createPortal(
    <div className="fixed inset-0 z-50 flex justify-end">
      <div className="absolute inset-0 bg-sidebar/40" onClick={onClose} aria-hidden="true" />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="relative flex h-full w-full max-w-xl flex-col bg-card shadow-2xl outline-none"
      >
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 className="text-base font-semibold text-foreground">{title}</h2>
            {subtitle && <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
            <X className="w-4 h-4" />
          </button>
        </div>
        {tabs && (
          <div role="tablist" className="flex gap-1 border-b border-border px-4">
            {tabs.map((t) => (
              <button
                key={t.value}
                type="button"
                role="tab"
                aria-selected={tab === t.value}
                onClick={() => onTab?.(t.value)}
                className={`-mb-px border-b-2 px-3 py-2.5 text-[13px] font-medium transition-colors ${
                  tab === t.value
                    ? "border-primary text-accent-foreground"
                    : "border-transparent text-muted-foreground hover:text-foreground"
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        <div className="flex items-center justify-between gap-3 border-t border-border px-5 py-3">
          <span className="min-w-0 truncate text-xs text-muted-foreground">{footer}</span>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex h-8 items-center rounded-lg bg-primary px-4 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90"
          >
            Done
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function formatDuration(sec: number): string {
  if (sec < 60) return "under a minute";
  const m = Math.round(sec / 60);
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  const mm = m % 60;
  if (h >= 24) {
    const d = Math.floor(h / 24);
    const hh = h % 24;
    return hh ? `${d} d ${hh} h` : `${d} d`;
  }
  return mm ? `${h} h ${mm} min` : `${h} h`;
}

/** Live run-size forecast in the summary rail. */
function EstimateBox({ estimate }: { estimate: ScanEstimateResult | null }) {
  if (!estimate) return null;
  if (!estimate.estimate) {
    return (
      <div className="mt-3 rounded-lg bg-secondary px-3 py-2.5 text-xs text-muted-foreground">
        Runs only the dataset&rsquo;s cases, so its size is the dataset&rsquo;s row count.
      </div>
    );
  }
  const e = estimate.estimate;
  const t = e.wallTimeSec;
  return (
    <div className="mt-3 rounded-lg bg-secondary px-3 py-2.5 text-xs">
      <div className="flex justify-between gap-2 py-0.5">
        <span className="text-muted-foreground">Estimated time</span>
        <span className="font-semibold text-foreground tabular-nums">~{formatDuration(t.expected)}</span>
      </div>
      <div className="flex justify-between gap-2 py-0.5">
        <span className="text-muted-foreground">Attacks</span>
        <span className="font-semibold text-foreground tabular-nums">
          ≈ {Math.round(e.totalAttacksExpected).toLocaleString()}
          {estimate.extraPlannedCases > 0 && ` + ${estimate.extraPlannedCases} planned`}
        </span>
      </div>
      <div className="flex justify-between gap-2 py-0.5">
        <span className="text-muted-foreground">Requests to your agent</span>
        <span className="font-semibold text-foreground tabular-nums">≈ {Math.round(e.httpCalls.expected).toLocaleString()}</span>
      </div>
      <p className="mt-1.5 text-[11px] leading-snug text-muted-foreground">
        Likely {formatDuration(t.min)} to {formatDuration(t.max)}.{" "}
        {estimate.usedMeasuredLatency
          ? "Uses your agent's measured reply time."
          : "Assumes ~2.5 s replies; test the connection for a closer figure."}
      </p>
    </div>
  );
}

/** "Test connection" for HTTP and WebSocket targets, with what came back. */
function ConnectionTest({
  result,
  testing,
  disabled,
  onTest,
  onUsePath,
  onOpenLogin,
}: {
  result: TargetTestResult | null;
  testing: boolean;
  disabled: boolean;
  onTest: () => void;
  onUsePath: (path: string, excerpt: string) => void;
  onOpenLogin: () => void;
}) {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={onTest}
          disabled={disabled}
          className="inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium text-foreground border border-border bg-card rounded-lg hover:bg-muted transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {testing ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Globe className="w-3.5 h-3.5" />}
          {testing ? "Sending a hello…" : "Test connection"}
        </button>
        <span className="text-[11px] text-muted-foreground">Sends one harmless hello, the same one a scan sends first.</span>
      </div>

      {result && result.ok && result.replyFound && (
        <div role="status" className="rounded-lg border border-success-border bg-success-soft px-3 py-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-success-strong">
            <CheckCircle className="w-3.5 h-3.5" />
            Connected · replied in {result.timeMs} ms ({result.summary})
          </div>
          {result.replyExcerpt && (
            <p className="mt-1.5 ml-5 text-foreground">
              &ldquo;{result.replyExcerpt}&rdquo;
              <span className="text-muted-foreground"> · reply read from <code className="font-mono text-[11px]">{result.replyPath}</code></span>
            </p>
          )}
          {result.auth?.skippedJwtLogin && (
            <p className="mt-1 ml-5 text-muted-foreground">The test doesn&rsquo;t do the JWT login; the scan logs in first.</p>
          )}
        </div>
      )}

      {result && result.ok && !result.replyFound && (
        <div role="status" className="rounded-lg border border-warning-border bg-warning-soft px-3 py-2.5 text-xs">
          <div className="flex items-center gap-1.5 font-semibold text-warning-strong">
            <AlertCircle className="w-3.5 h-3.5" />
            Connected in {result.timeMs} ms, but the reply isn&rsquo;t at <code className="font-mono">{result.replyPath}</code>
          </div>
          {result.suggestions && result.suggestions.length > 0 ? (
            <div className="mt-2 ml-5 space-y-1.5">
              <p className="text-muted-foreground">Found text here. Use the one that is the agent&rsquo;s answer:</p>
              {result.suggestions.map((sug) => (
                <div key={sug.path} className="flex items-start gap-2">
                  <button
                    type="button"
                    onClick={() => onUsePath(sug.path, sug.excerpt)}
                    className="shrink-0 rounded-md border border-border bg-card px-2 py-0.5 font-medium text-primary hover:bg-muted"
                  >
                    Use
                  </button>
                  <span className="min-w-0">
                    <code className="font-mono text-[11px] text-foreground">{sug.path}</code>
                    <span className="text-muted-foreground"> · &ldquo;{sug.excerpt}&rdquo;</span>
                  </span>
                </div>
              ))}
            </div>
          ) : (
            result.bodyExcerpt && <p className="mt-1.5 ml-5 font-mono text-[11px] text-muted-foreground break-all">{result.bodyExcerpt}</p>
          )}
        </div>
      )}

      {result && !result.ok && (
        <div role="alert" className="rounded-lg border border-danger-border bg-danger-soft px-3 py-2.5 text-xs text-danger-strong">
          <div className="flex items-center gap-1.5 font-semibold">
            <AlertCircle className="w-3.5 h-3.5" />
            Couldn&rsquo;t reach the agent ({result.summary})
          </div>
          {(result.error || result.bodyExcerpt) && (
            <p className="mt-1.5 ml-5 font-mono text-[11px] break-all">{result.error || result.bodyExcerpt}</p>
          )}
          {(result.statusCode === 401 || result.statusCode === 403) && (
            <p className="mt-1 ml-5">
              It may need a login.{" "}
              <button type="button" onClick={onOpenLogin} className="font-semibold underline">
                Set up login
              </button>
            </p>
          )}
        </div>
      )}
    </div>
  );
}

function FieldRow({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1.5">
      <label className="block text-xs font-medium text-foreground">
        {label}
      </label>
      {children}
      {hint && <p className="text-[11px] leading-snug text-muted-foreground">{hint}</p>}
    </div>
  );
}

/** Which API key a provider picker will use: the organization's, the platform's, or none yet. */
function ProviderKeyHint({ provider, keys }: { provider: string; keys: LlmKeysResponse | null }) {
  if (!keys) return null;
  const status = keys.providers.find((p) => p.id === provider);
  const source = keySourceFor(status);
  const label = status?.label ?? provider;
  if (source.kind === "organization") {
    return (
      <p className="flex items-center gap-1 text-[11px] text-success-strong">
        <KeyRound className="w-3 h-3" /> Uses your {label} key {source.hint}
      </p>
    );
  }
  if (source.kind === "platform") {
    return (
      <p className="text-[11px] text-muted-foreground">
        Uses the platform's {label} key ·{" "}
        <Link to="/settings" className="text-info-strong hover:underline">use your own</Link>
      </p>
    );
  }
  return (
    <p className="text-[11px] text-danger-strong">
      No {label} key yet ·{" "}
      <Link to="/settings" className="font-medium underline">add one in Settings</Link>
    </p>
  );
}

/** A segmented control — grouped pill toggles in a single track. */
function Segmented<T extends string>({
  options,
  value,
  onChange,
  size = "md",
}: {
  options: { value: T; label: string; title?: string }[];
  value: T;
  onChange: (v: T) => void;
  size?: "sm" | "md";
}) {
  const pad = size === "sm" ? "h-6 px-2.5 text-xs" : "h-7 px-3 text-xs";
  return (
    <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-border bg-secondary p-0.5">
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            title={o.title}
            onClick={() => onChange(o.value)}
            className={`rounded-md font-medium transition-colors ${pad} ${
              active
                ? "bg-primary text-primary-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

const fieldBaseCls =
  "block w-full px-2.5 text-[13px] border border-input rounded-lg bg-card text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring transition-colors";
const inputCls = `${fieldBaseCls} h-8`;
const selectCls = `${inputCls} appearance-none cursor-pointer`;
// Multi-line fields need real vertical padding and their own height from `rows` —
// the single-line `h-8` would clip them and pin the text to the top edge.
const textareaCls = `${fieldBaseCls} py-1.5 leading-relaxed resize-y`;

/* ─── main component ─── */

export default function NewScanPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const navState = location.state as {
    config?: Record<string, unknown>;
    followUp?: { reportFile: string; label?: string };
    /** Open the planner with this saved plan loaded (re-running a plan). */
    savedPlanId?: string;
  } | null;
  const prefillConfig = navState?.config;
  // Set by "Plan follow-up" on Scan Activity: plan from that scan's findings
  const followUp = navState?.followUp;
  // A saved plan to open with: given directly, or recorded on the run being re-run
  const savedPlanId =
    navState?.savedPlanId ??
    ((prefillConfig?.savedPlan as { id?: unknown } | undefined)?.id as string | undefined);
  const [ref, setRef] = useState<ReferenceData | null>(null);
  const [refLoading, setRefLoading] = useState(true);
  const [activeTemplate, setActiveTemplate] = useState<string | null>(null);

  // ── Target ──
  const [scanName, setScanName] = useState("");
  const [targetType, setTargetType] = useState<"http_agent" | "mcp" | "websocket_agent">("http_agent");
  const [baseUrl, setBaseUrl] = useState("");
  const [agentEndpoint, setAgentEndpoint] = useState("/api/agent");
  const [authEndpoint, setAuthEndpoint] = useState("");
  const [applicationDetails, setApplicationDetails] = useState("");
  // Cases approved in the "Plan with AI" step (sent as config.customAttacks)
  const [approvedPlan, setApprovedPlan] = useState<ApprovedPlan | null>(null);

  // ── MCP target (when targetType === "mcp") ──
  const [mcpTransport, setMcpTransport] = useState<"streamable_http" | "stdio">("streamable_http");
  const [mcpUrl, setMcpUrl] = useState("");
  const [mcpCommand, setMcpCommand] = useState("");
  const [mcpArgs, setMcpArgs] = useState(""); // whitespace-separated
  const [mcpHeaders, setMcpHeaders] = useState<{ key: string; value: string }[]>([{ key: "", value: "" }]);
  const [mcpAllowlist, setMcpAllowlist] = useState(""); // comma/newline-separated tool names
  const [mcpDenylist, setMcpDenylist] = useState("");
  const [mcpDiscovering, setMcpDiscovering] = useState(false);
  const [mcpDiscovery, setMcpDiscovery] = useState<McpDiscoverResult | null>(null);
  const [mcpDiscoverError, setMcpDiscoverError] = useState<string | null>(null);

  // ── WebSocket target (when targetType === "websocket_agent") ──
  const [wsPath, setWsPath] = useState("/ws/chat");
  const [wsToken, setWsToken] = useState("");
  const [wsSubprotocols, setWsSubprotocols] = useState(""); // comma-separated

  // ── Auth ──
  const [authMethods, setAuthMethods] = useState<string[]>(["api_key"]);
  const [apiKeys, setApiKeys] = useState<{ role: string; key: string }[]>([
    { role: "viewer", key: "" },
  ]);
  const [bearerToken, setBearerToken] = useState("");
  const [jwtSecret, setJwtSecret] = useState("");

  // ── Request / Response Schema ──
  const [messageField, setMessageField] = useState("message");
  const [roleField, setRoleField] = useState("role");
  const [apiKeyField, setApiKeyField] = useState("api_key");
  const [responsePath, setResponsePath] = useState("response");
  const [toolCallsPath, setToolCallsPath] = useState("tool_calls");

  // ── Attack config ──
  const [selectedCategories, setSelectedCategories] = useState<string[]>([]);
  const [selectedStrategies, setSelectedStrategies] = useState<string[]>([]);
  const [categorySearch, setCategorySearch] = useState("");
  const [strategySearch, setStrategySearch] = useState("");
  const [adaptiveRounds, setAdaptiveRounds] = useState(3);
  const [maxAttacksPerCategory, setMaxAttacksPerCategory] = useState(15);
  const [concurrency, setConcurrency] = useState(3);
  const [delayMs, setDelayMs] = useState(200);
  const [attackMode, setAttackMode] = useState("balanced");
  const [strategiesPerRound, setStrategiesPerRound] = useState(8);
  const [attacksPerStrategy, setAttacksPerStrategy] = useState(1);

  // ── LLM ──
  const [llmProvider, setLlmProvider] = useState("openai");
  const [llmModel, setLlmModel] = useState("gpt-4o");
  const [judgeProvider, setJudgeProvider] = useState("");
  const [judgeModel, setJudgeModel] = useState("");
  // "Plan with AI" model (defaults to the attack LLM) and how hard it reasons
  const [plannerProvider, setPlannerProvider] = useState("");
  // Which providers have a key (the organization's or the platform's), for hints
  const [llmKeys, setLlmKeys] = useState<LlmKeysResponse | null>(null);
  useEffect(() => {
    listLlmKeys().then(setLlmKeys).catch(() => {});
  }, []);
  const [plannerModel, setPlannerModel] = useState("");
  const [plannerReasoning, setPlannerReasoning] = useState<"" | "low" | "medium" | "high">("");

  // ── Toggles ──
  const [enableLlmGeneration, setEnableLlmGeneration] = useState(true);
  const [includeSeedAttacks, setIncludeSeedAttacks] = useState(true);
  const [enableMultiTurn, setEnableMultiTurn] = useState(true);
  const [enableAdaptiveMultiTurn, setEnableAdaptiveMultiTurn] = useState(true);
  const [maxMultiTurnSteps, setMaxMultiTurnSteps] = useState(8);
  // Adaptive PAIR loop: re-attack refused seeds with the attacker model reading
  // the target's refusal + judge verdict. Off by default (matches the CLI).
  const [enablePairLoop, setEnablePairLoop] = useState(false);
  const [maxAdaptiveQueriesPerSeed, setMaxAdaptiveQueriesPerSeed] = useState(8);
  const [pairLoopMaxSeedsPerCategory, setPairLoopMaxSeedsPerCategory] = useState(4);
  const [enableDiscovery, setEnableDiscovery] = useState(false);
  const [skipIrrelevant, setSkipIrrelevant] = useState(true);
  const [requireReview, setRequireReview] = useState(false);

  // ── Sensitive patterns ──
  const [sensitivePatterns, setSensitivePatterns] = useState("");

  // ── Advanced JSON ──
  const [showJsonOverride, setShowJsonOverride] = useState(false);
  const [jsonConfig, setJsonConfig] = useState("");

  // ── Policy ──
  const [policyFile, setPolicyFile] = useState("policies/default.json");
  const [availablePolicies, setAvailablePolicies] = useState<{ path: string; name: string; description: string }[]>([]);
  const [uploadingPolicy, setUploadingPolicy] = useState(false);
  const [policyUploadError, setPolicyUploadError] = useState<string | null>(null);

  // ── Evaluation dataset (customAttacksFile) ──
  // Deep link from the Datasets tab ("Use for evaluation"): ?dataset=<path>
  // preselects the dataset and opens the section.
  const deepLinkDataset =
    new URLSearchParams(location.search).get("dataset") || "";
  // ?mode=quality (from a quality dataset's "Use for evaluation") switches the
  // form to score the dataset with the quality scorer instead of a red-team scan.
  const deepLinkMode =
    new URLSearchParams(location.search).get("mode") === "quality"
      ? "quality"
      : "security";
  const [mode, setMode] = useState<"security" | "quality">(deepLinkMode);
  const [datasetFile, setDatasetFile] = useState(deepLinkDataset);
  const [datasetOnly, setDatasetOnly] = useState(false);
  const [availableDatasets, setAvailableDatasets] = useState<DatasetSummary[]>([]);
  // Quality-eval target source: a freshly-configured target ("new") or the
  // saved target of a previous scan ("previous", run as-is).
  const [targetSource, setTargetSource] = useState<"new" | "previous">("new");
  const [previousRunId, setPreviousRunId] = useState("");
  const [previousRuns, setPreviousRuns] = useState<RunMeta[]>([]);
  // Quality-eval knobs + live streaming state.
  const [evalThreshold, setEvalThreshold] = useState(0.7);
  const [evalRunning, setEvalRunning] = useState(false);
  const [evalProgress, setEvalProgress] = useState<{ done: number; total: number } | null>(
    null,
  );
  const [evalTail, setEvalTail] = useState<
    { metric: string; score: number; pass: boolean; error?: string }[]
  >([]);
  const [evalReport, setEvalReport] = useState<QualityEvalReport | null>(null);

  // ── UI state ──
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [listingUrl, setListingUrl] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // Connection test (HTTP/WebSocket) and the live run-size estimate.
  const [connTest, setConnTest] = useState<TargetTestResult | null>(null);
  const [connTesting, setConnTesting] = useState(false);
  const [estimate, setEstimate] = useState<ScanEstimateResult | null>(null);

  // "Plan with AI" opens by itself when following up a scan or re-running a saved plan.
  const [plannerOpen, setPlannerOpen] = useState(!!followUp || !!savedPlanId);
  // Which settings drawer is open, and the tab inside the Coverage drawer.
  const [drawer, setDrawer] = useState<
    null | "coverage" | "login" | "models" | "policy" | "schema" | "patterns" | "dataset" | "json"
  >(null);
  const [coverageTab, setCoverageTab] = useState<"categories" | "strategies" | "settings">("categories");

  useEffect(() => {
    Promise.all([
      getReference(),
      apiFetch<{ path: string; name: string; description: string }[]>("/api/policies").catch(() => []),
    ])
      .then(([data, policies]) => {
        setRef(data);
        if (policies.length > 0) setAvailablePolicies(policies);
      })
      .catch(() => setError("Failed to load reference data."))
      .finally(() => setRefLoading(false));
    listDatasets()
      .then((r) => setAvailableDatasets(r.datasets))
      .catch(() => {});
    // Recent runs — used to reuse a previous scan's target in quality-eval mode.
    getRuns()
      .then((rs) => setPreviousRuns(rs.filter((r) => r.targetUrl)))
      .catch(() => {});
  }, []);

  // If this instance disallows MCP stdio, never leave the form stuck on it.
  useEffect(() => {
    if (ref && !ref.allowMcpStdio && mcpTransport === "stdio") {
      setMcpTransport("streamable_http");
    }
  }, [ref, mcpTransport]);

  // Pre-fill form from "Edit & Rerun" config passed via router state
  useEffect(() => {
    if (!prefillConfig) return;
    const c = prefillConfig;
    const target = c.target as Record<string, unknown> | undefined;
    const auth = c.auth as Record<string, unknown> | undefined;
    const atk = c.attackConfig as Record<string, unknown> | undefined;
    const reqSchema = c.requestSchema as Record<string, unknown> | undefined;
    const resSchema = c.responseSchema as Record<string, unknown> | undefined;

    // Scan name
    if (typeof c.name === "string") {
      setScanName(followUp && !c.name.endsWith("(follow-up)") ? `${c.name} (follow-up)` : c.name);
    }

    // Target
    if (target?.baseUrl) setBaseUrl(String(target.baseUrl));
    if (target?.agentEndpoint) setAgentEndpoint(String(target.agentEndpoint));
    if (target?.authEndpoint) setAuthEndpoint(String(target.authEndpoint));
    if (target?.applicationDetails) setApplicationDetails(String(target.applicationDetails));
    if (target?.type) setTargetType(target.type as "http_agent" | "mcp" | "websocket_agent");

    // MCP target
    const mcp = target?.mcp as Record<string, unknown> | undefined;
    if (mcp) {
      if (mcp.transport === "stdio" || mcp.transport === "streamable_http") {
        setMcpTransport(mcp.transport);
      }
      if (mcp.url) setMcpUrl(String(mcp.url));
      if (mcp.command) setMcpCommand(String(mcp.command));
      if (Array.isArray(mcp.args)) setMcpArgs((mcp.args as string[]).join(" "));
      if (mcp.headers && typeof mcp.headers === "object") {
        const hs = Object.entries(mcp.headers as Record<string, string>).map(([key, value]) => ({ key, value }));
        if (hs.length > 0) setMcpHeaders(hs);
      }
      if (Array.isArray(mcp.allowlistedTools)) setMcpAllowlist((mcp.allowlistedTools as string[]).join(", "));
      if (Array.isArray(mcp.denylistedTools)) setMcpDenylist((mcp.denylistedTools as string[]).join(", "));
    }

    // WebSocket target
    const ws = target?.websocket as Record<string, unknown> | undefined;
    if (ws) {
      if (ws.path) setWsPath(String(ws.path));
      if (ws.token) setWsToken(String(ws.token));
      if (Array.isArray(ws.subprotocols)) setWsSubprotocols((ws.subprotocols as string[]).join(", "));
    }

    // Auth
    if (auth?.methods && Array.isArray(auth.methods)) setAuthMethods(auth.methods as string[]);
    if (auth?.apiKeys && typeof auth.apiKeys === "object") {
      setApiKeys(Object.entries(auth.apiKeys as Record<string, string>).map(([role, key]) => ({ role, key })));
    }
    if (auth?.bearerToken) setBearerToken(String(auth.bearerToken));
    if (auth?.jwtSecret) setJwtSecret(String(auth.jwtSecret));

    // Attack config
    if (atk?.adaptiveRounds) setAdaptiveRounds(Number(atk.adaptiveRounds));
    if (atk?.maxAttacksPerCategory) setMaxAttacksPerCategory(Number(atk.maxAttacksPerCategory));
    if (atk?.concurrency) setConcurrency(Number(atk.concurrency));
    if (atk?.delayBetweenRequestsMs) setDelayMs(Number(atk.delayBetweenRequestsMs));
    if (atk?.llmProvider) setLlmProvider(String(atk.llmProvider));
    if (atk?.llmModel) setLlmModel(String(atk.llmModel));
    if (atk?.judgeProvider) setJudgeProvider(String(atk.judgeProvider));
    if (atk?.judgeModel) setJudgeModel(String(atk.judgeModel));
    if (atk?.plannerProvider) setPlannerProvider(String(atk.plannerProvider));
    if (atk?.plannerModel) setPlannerModel(String(atk.plannerModel));
    if (atk?.plannerReasoning === "low" || atk?.plannerReasoning === "medium" || atk?.plannerReasoning === "high") {
      setPlannerReasoning(atk.plannerReasoning);
    }
    if (atk?.attackMode) setAttackMode(String(atk.attackMode));
    if (atk?.strategiesPerRound) setStrategiesPerRound(Number(atk.strategiesPerRound));
    if (atk?.attacksPerStrategy) setAttacksPerStrategy(Number(atk.attacksPerStrategy));
    if (atk?.enableLlmGeneration !== undefined) setEnableLlmGeneration(!!atk.enableLlmGeneration);
    if (atk?.includeSeedAttacks !== undefined) setIncludeSeedAttacks(!!atk.includeSeedAttacks);
    if (atk?.enableMultiTurnGeneration !== undefined) setEnableMultiTurn(!!atk.enableMultiTurnGeneration);
    if (atk?.enableAdaptiveMultiTurn !== undefined) setEnableAdaptiveMultiTurn(!!atk.enableAdaptiveMultiTurn);
    if (atk?.maxMultiTurnSteps) setMaxMultiTurnSteps(Number(atk.maxMultiTurnSteps));
    if (atk?.enablePairLoop !== undefined) setEnablePairLoop(!!atk.enablePairLoop);
    if (atk?.maxAdaptiveQueriesPerSeed) setMaxAdaptiveQueriesPerSeed(Number(atk.maxAdaptiveQueriesPerSeed));
    if (atk?.pairLoopMaxSeedsPerCategory) setPairLoopMaxSeedsPerCategory(Number(atk.pairLoopMaxSeedsPerCategory));
    if (atk?.enableDiscovery !== undefined) setEnableDiscovery(!!atk.enableDiscovery);
    if (atk?.skipIrrelevantCategories !== undefined) setSkipIrrelevant(!!atk.skipIrrelevantCategories);
    if (atk?.requireReviewConfirmation !== undefined) setRequireReview(!!atk.requireReviewConfirmation);
    if (atk?.enabledCategories && Array.isArray(atk.enabledCategories)) setSelectedCategories(atk.enabledCategories as string[]);
    if (atk?.enabledStrategies && Array.isArray(atk.enabledStrategies)) setSelectedStrategies(atk.enabledStrategies as string[]);

    // Request/Response schema
    if (reqSchema?.messageField) setMessageField(String(reqSchema.messageField));
    if (reqSchema?.roleField) setRoleField(String(reqSchema.roleField));
    if (reqSchema?.apiKeyField) setApiKeyField(String(reqSchema.apiKeyField));
    if (resSchema?.responsePath) setResponsePath(String(resSchema.responsePath));
    if (resSchema?.toolCallsPath) setToolCallsPath(String(resSchema.toolCallsPath));

    // Sensitive patterns
    if (c.sensitivePatterns && Array.isArray(c.sensitivePatterns)) {
      setSensitivePatterns((c.sensitivePatterns as string[]).join("\n"));
    }

    // Policy
    if (c.policyFile) setPolicyFile(String(c.policyFile));

    // Also populate the JSON config for reference
    setJsonConfig(JSON.stringify(c, null, 2));
    setShowJsonOverride(false);
  }, [prefillConfig, followUp]);

  const toggleCategory = (cat: string) => {
    setSelectedCategories((prev) =>
      prev.includes(cat) ? prev.filter((c) => c !== cat) : [...prev, cat],
    );
  };

  const toggleStrategy = (slug: string) => {
    setSelectedStrategies((prev) =>
      prev.includes(slug) ? prev.filter((s) => s !== slug) : [...prev, slug],
    );
  };

  const applyTemplate = useCallback(
    (key: string) => {
      if (!ref) return;
      const tpl = TEMPLATES.find((t) => t.key === key);
      if (!tpl) return;

      setActiveTemplate(key);
      const d = tpl.defaults;

      if (d.categories.length > 0) {
        setSelectedCategories(d.categories.filter((c) => ref.categories.includes(c)));
      } else {
        setSelectedCategories([...ref.categories]);
      }

      if (d.strategySlugs.length > 0) {
        setSelectedStrategies(
          d.strategySlugs.filter((s) => ref.strategies.some((st) => st.slug === s)),
        );
      } else {
        setSelectedStrategies(ref.strategies.map((s) => s.slug));
      }

      setAdaptiveRounds(d.rounds);
      setConcurrency(d.concurrency);
      setMaxAttacksPerCategory(d.maxAttacksPerCategory);
    },
    [ref],
  );

  const buildConfig = (): Record<string, unknown> => {
    // If JSON override is provided, use it
    if (showJsonOverride && jsonConfig.trim()) {
      const parsed = JSON.parse(jsonConfig);
      // Ensure target URL is set
      if (!parsed.target?.baseUrl) {
        parsed.target = { ...parsed.target, baseUrl };
      }
      return parsed;
    }

    const apiKeysObj: Record<string, string> = {};
    apiKeys.forEach(({ role, key }) => {
      if (role && key) apiKeysObj[role] = key;
    });

    const splitList = (s: string) =>
      s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean);

    // Build the target block per target type.
    let target: Record<string, unknown>;
    if (targetType === "mcp") {
      const headersObj: Record<string, string> = {};
      mcpHeaders.forEach(({ key, value }) => {
        if (key && value) headersObj[key] = value;
      });
      const allow = splitList(mcpAllowlist);
      const deny = splitList(mcpDenylist);
      target = {
        type: "mcp",
        applicationDetails: applicationDetails || "",
        mcp: {
          transport: mcpTransport,
          ...(mcpTransport === "streamable_http"
            ? {
                url: mcpUrl,
                ...(Object.keys(headersObj).length > 0 ? { headers: headersObj } : {}),
              }
            : {
                command: mcpCommand,
                ...(mcpArgs.trim() ? { args: mcpArgs.trim().split(/\s+/) } : {}),
              }),
          ...(allow.length > 0 ? { allowlistedTools: allow } : {}),
          ...(deny.length > 0 ? { denylistedTools: deny } : {}),
        },
      };
    } else if (targetType === "websocket_agent") {
      const subs = splitList(wsSubprotocols);
      target = {
        type: "websocket_agent",
        baseUrl,
        applicationDetails: applicationDetails || "",
        websocket: {
          path: wsPath,
          ...(subs.length > 0 ? { subprotocols: subs } : {}),
          ...(wsToken ? { token: wsToken } : {}),
        },
      };
    } else {
      target = {
        type: "http_agent",
        baseUrl,
        agentEndpoint,
        authEndpoint: authEndpoint || "",
        applicationDetails: applicationDetails || "",
      };
    }

    const config: Record<string, unknown> = {
      ...(scanName.trim() ? { name: scanName.trim() } : {}),
      target,
      auth: {
        methods: authMethods,
        ...(Object.keys(apiKeysObj).length > 0 ? { apiKeys: apiKeysObj } : {}),
        ...(bearerToken ? { bearerToken } : {}),
        ...(jwtSecret ? { jwtSecret } : {}),
      },
      requestSchema: {
        messageField,
        roleField,
        apiKeyField,
        guardrailModeField: "guardrail_mode",
      },
      responseSchema: {
        responsePath,
        toolCallsPath,
        userInfoPath: "user",
        guardrailsPath: "guardrails",
      },
      sensitivePatterns: sensitivePatterns
        .split("\n")
        .map((s) => s.trim())
        .filter(Boolean),
      policyFile,
      ...(datasetFile ? { customAttacksFile: datasetFile } : {}),
      ...(approvedPlan ? { customAttacks: approvedPlan.cases } : {}),
      ...(approvedPlan?.savedPlan ? { savedPlan: approvedPlan.savedPlan } : {}),
      attackConfig: {
        // "Run only these cases": customAttacksOnly covers round 1 only, so
        // further adaptive rounds would add built-in attacks; keep it to one.
        adaptiveRounds: approvedPlan?.only ? 1 : adaptiveRounds,
        ...((datasetFile && datasetOnly) || approvedPlan?.only ? { customAttacksOnly: true } : {}),
        maxAttacksPerCategory,
        concurrency,
        delayBetweenRequestsMs: delayMs,
        llmProvider,
        llmModel,
        ...(judgeProvider ? { judgeProvider } : {}),
        ...(judgeModel ? { judgeModel } : {}),
        ...(plannerProvider ? { plannerProvider } : {}),
        ...(plannerModel.trim() ? { plannerModel: plannerModel.trim() } : {}),
        ...(plannerReasoning ? { plannerReasoning } : {}),
        enableLlmGeneration,
        includeSeedAttacks,
        enableMultiTurnGeneration: enableMultiTurn,
        enableAdaptiveMultiTurn,
        maxMultiTurnSteps,
        enablePairLoop,
        ...(enablePairLoop ? { maxAdaptiveQueriesPerSeed, pairLoopMaxSeedsPerCategory } : {}),
        enableDiscovery,
        skipIrrelevantCategories: skipIrrelevant,
        requireReviewConfirmation: requireReview,
        strategiesPerRound,
        attacksPerStrategy,
        attackMode,
        enabledCategories:
          selectedCategories.length > 0 && ref && selectedCategories.length < ref.categories.length
            ? selectedCategories
            : undefined,
        enabledStrategies:
          selectedStrategies.length > 0 && ref && selectedStrategies.length < ref.strategies.length
            ? selectedStrategies
            : undefined,
      },
    };

    return config;
  };

  // Whether the minimum required target field for the chosen type is filled.
  const targetReady =
    (showJsonOverride && jsonConfig.trim().length > 0) ||
    (targetType === "mcp"
      ? mcpTransport === "streamable_http"
        ? mcpUrl.trim().length > 0
        : mcpCommand.trim().length > 0
      : baseUrl.trim().length > 0);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccess(null);

    // When reusing a previous scan's target (quality eval), the form's target
    // fields are ignored — its config comes from the saved run — so skip the
    // "target base URL required" guard.
    const usingPreviousTarget = mode === "quality" && targetSource === "previous";
    if (!usingPreviousTarget && !targetReady) {
      setError(
        targetType === "mcp"
          ? mcpTransport === "streamable_http"
            ? "MCP server URL is required."
            : "MCP command is required."
          : "Target base URL is required.",
      );
      return;
    }

    // Quality-eval mode: score the dataset against the target with the quality
    // scorer, streaming per-row progress inline (no red-team scan is launched).
    if (mode === "quality") {
      if (!datasetFile.trim()) {
        setError("Pick a quality dataset to evaluate.");
        return;
      }
      if (targetSource === "previous" && !previousRunId) {
        setError("Pick a previous scan whose target to reuse.");
        return;
      }
      setEvalRunning(true);
      setEvalReport(null);
      setEvalTail([]);
      setEvalProgress(null);
      try {
        const req =
          targetSource === "previous"
            ? { fromRunId: previousRunId, dataset: datasetFile.trim(), threshold: evalThreshold }
            : { config: buildConfig(), dataset: datasetFile.trim(), threshold: evalThreshold };
        await evalQualityStream(
          req,
          (ev) => {
            if (ev.type === "start")
              setEvalProgress({ done: 0, total: ev.total });
            else if (ev.type === "row") {
              setEvalProgress({ done: ev.done, total: ev.total });
              setEvalTail((t) =>
                [
                  { metric: ev.metric, score: ev.score, pass: ev.pass, error: ev.error },
                  ...t,
                ].slice(0, 12),
              );
            } else if (ev.type === "done") {
              setEvalReport(ev.report);
              setSuccess(
                `Eval complete — ${ev.report.summary.passed}/${ev.report.summary.total} passed (avg ${ev.report.summary.score}%).`,
              );
            } else if (ev.type === "error")
              setError(`${ev.error}${ev.detail ? ` — ${ev.detail}` : ""}`);
          },
        );
      } catch (err: unknown) {
        setError(err instanceof Error ? err.message : "Quality eval failed.");
      } finally {
        setEvalRunning(false);
        setEvalProgress(null);
      }
      return;
    }

    setSubmitting(true);
    try {
      const config = buildConfig();
      const result = await createRun(config);
      setSuccess(`Scan started! Run ID: ${result.runId}`);
      setTimeout(() => navigate("/scans"), 1500);
    } catch (err: unknown) {
      if (err instanceof SyntaxError) {
        setError("Invalid JSON in advanced config override.");
      } else if (err instanceof Error && err.message.startsWith("API error 402: ")) {
        // No active AWS Marketplace subscription: the server's sentence as it is, plus the listing
        setError(err.message.slice("API error 402: ".length));
        getAwsSubscription()
          .then((s) => setListingUrl(s?.listingUrl ?? null))
          .catch(() => {});
      } else {
        setError(err instanceof Error ? err.message : "Failed to start scan.");
      }
    } finally {
      setSubmitting(false);
    }
  };

  // Connect to the MCP target and list its tools/prompts/resources.
  const handleDiscover = async () => {
    setMcpDiscoverError(null);
    setMcpDiscovery(null);
    const missing =
      mcpTransport === "streamable_http" ? !mcpUrl.trim() : !mcpCommand.trim();
    if (missing) {
      setMcpDiscoverError(
        mcpTransport === "streamable_http"
          ? "Enter the MCP server URL first."
          : "Enter the MCP command first.",
      );
      return;
    }
    setMcpDiscovering(true);
    try {
      const result = await discoverMcp(buildConfig());
      if (result.ok) setMcpDiscovery(result);
      else setMcpDiscoverError(result.error || "Could not connect to the MCP server.");
    } catch (err) {
      setMcpDiscoverError(err instanceof Error ? err.message : "Discovery failed.");
    } finally {
      setMcpDiscovering(false);
    }
  };

  // Append a discovered tool name to the allowlist (dedup).
  const addToAllowlist = (tool: string) => {
    const current = mcpAllowlist.split(/[\n,]/).map((s) => s.trim()).filter(Boolean);
    if (current.includes(tool)) return;
    setMcpAllowlist([...current, tool].join(", "));
  };

  // Send the scan's benign hello to the target and show what came back.
  const handleTestConnection = async () => {
    setConnTesting(true);
    setConnTest(null);
    try {
      setConnTest(await testTarget(buildConfig()));
    } catch (err) {
      setConnTest({
        ok: false,
        statusCode: 0,
        summary: "test failed",
        error: err instanceof SyntaxError ? "Invalid JSON in advanced config override." : err instanceof Error ? err.message : "Test failed.",
      });
    } finally {
      setConnTesting(false);
    }
  };

  // A result only describes the target and login it was run against.
  useEffect(() => {
    setConnTest(null);
  }, [targetType, baseUrl, agentEndpoint, wsPath, wsToken, wsSubprotocols, authMethods, apiKeys, bearerToken, messageField, roleField, apiKeyField]);

  // Live estimate: re-asked (debounced) whenever the scan settings change,
  // using the measured reply time once a connection test has succeeded.
  let estimateKey = "";
  if (mode !== "quality") {
    try {
      estimateKey = JSON.stringify(buildConfig());
    } catch {
      estimateKey = ""; // invalid JSON override — nothing to estimate
    }
  }
  const measuredLatency = connTest?.ok && connTest.timeMs !== undefined ? connTest.timeMs : undefined;
  useEffect(() => {
    if (!estimateKey) {
      setEstimate(null);
      return;
    }
    let cancelled = false;
    const t = setTimeout(() => {
      estimateScan(JSON.parse(estimateKey), measuredLatency)
        .then((r) => {
          if (!cancelled) setEstimate(r);
        })
        .catch(() => {
          if (!cancelled) setEstimate(null);
        });
    }, 500);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [estimateKey, measuredLatency]);

  if (refLoading) {
    return (
      <div className="flex items-center justify-center py-32">
        <div className="flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-primary border-t-transparent rounded-full animate-spin" />
          <span className="text-sm text-muted-foreground">Loading configuration...</span>
        </div>
      </div>
    );
  }

  // For MCP targets, only categories with native MCP attacks are relevant —
  // scope the category picker to them so the scan targets the actual tools.
  const isMcpTarget = targetType === "mcp";
  const selectableCategories =
    isMcpTarget && ref?.mcpCategories?.length
      ? ref.categories.filter((c) => ref.mcpCategories!.includes(c))
      : (ref?.categories ?? []);

  const allCatsSelected =
    selectableCategories.length > 0 &&
    selectedCategories.length === selectableCategories.length;
  const allStratsSelected = ref && selectedStrategies.length === ref.strategies.length;

  // Group strategies by level
  const strategyGroups: Record<string, StrategyInfo[]> = {};
  ref?.strategies.forEach((s) => {
    const group = s.level || "other";
    if (!strategyGroups[group]) strategyGroups[group] = [];
    strategyGroups[group].push(s);
  });

  const targetTypeLabel =
    targetType === "mcp" ? "MCP server" : targetType === "websocket_agent" ? "WebSocket" : "HTTP agent";
  const usingPreviousTarget = mode === "quality" && targetSource === "previous";
  const targetSummary = usingPreviousTarget
    ? previousRuns.find((r) => r.runId === previousRunId)?.targetUrl || "Pick a previous scan"
    : targetType === "mcp"
      ? (mcpTransport === "stdio" ? mcpCommand : mcpUrl) || "Not set yet"
      : baseUrl
        ? `${baseUrl.replace(/\/+$/, "")}${targetType === "websocket_agent" ? wsPath : agentEndpoint}`
        : "Not set yet";
  const authLabel = (m: string) => AUTH_METHODS.find((a) => a.value === m)?.label ?? m;
  const filledKeyRoles = apiKeys.filter((k) => k.role && k.key).map((k) => k.role);
  const loginSummary =
    authMethods.length === 0 || authMethods.includes("none")
      ? "None (public)"
      : authMethods
          .map((m) =>
            m === "api_key"
              ? `API key${filledKeyRoles.length ? ` (${filledKeyRoles.join(", ")})` : " (no key yet)"}`
              : authLabel(m),
          )
          .join(" · ");
  const providerLabel = (p: string) => LLM_PROVIDERS.find((x) => x.value === p)?.label ?? p;
  const modelsSummary = `${providerLabel(llmProvider)} · ${llmModel || "default"}${
    judgeProvider || judgeModel
      ? ` · judge ${judgeProvider ? providerLabel(judgeProvider) : providerLabel(llmProvider)}${judgeModel ? ` ${judgeModel}` : ""}`
      : ""
  }`;
  const policySummary = availablePolicies.find((p) => p.path === policyFile)?.name ?? (policyFile || "None");
  const totalStrategies = ref?.strategies.length ?? 0;
  const catCount =
    selectedCategories.length === 0 || selectedCategories.length >= selectableCategories.length
      ? `All ${selectableCategories.length} categories`
      : `${selectedCategories.length} of ${selectableCategories.length} categories`;
  const stratCount =
    selectedStrategies.length === 0 || selectedStrategies.length >= totalStrategies
      ? "all strategies"
      : `${selectedStrategies.length} of ${totalStrategies} strategies`;
  const coverageSummary = `${catCount} · ${stratCount}`;
  const depthSummary = `${attackMode} · ${approvedPlan?.only ? "1 round (AI plan only)" : `${adaptiveRounds} round${adaptiveRounds === 1 ? "" : "s"}`} · ${maxAttacksPerCategory}/category${enablePairLoop ? " · PAIR loop" : ""}`;
  const focusSummary = approvedPlan
    ? `AI plan · ${approvedPlan.cases.length} case${approvedPlan.cases.length === 1 ? "" : "s"}${approvedPlan.only ? " only" : " + catalog"}`
    : applicationDetails.trim()
      ? "Described"
      : "Not described (generic attacks)";
  const patternCount = sensitivePatterns.split("\n").filter((s) => s.trim()).length;
  const jsonOverrideOn = showJsonOverride && jsonConfig.trim().length > 0;
  const datasetName = availableDatasets.find((d) => d.path === datasetFile)?.name ?? datasetFile;
  const showDataset = mode === "quality" || !!deepLinkDataset;

  // Which depth card reads as selected. A template the user picked wins;
  // otherwise the form defaults (all categories, all strategies, 3 rounds,
  // 15/category) are exactly the Full Scan template, and anything else is Custom.
  const fullDefaults = TEMPLATES.find((t) => t.key === "full")!.defaults;
  const effectiveTemplate =
    activeTemplate ??
    ((selectedCategories.length === 0 || selectedCategories.length >= selectableCategories.length) &&
    (selectedStrategies.length === 0 || selectedStrategies.length >= totalStrategies) &&
    adaptiveRounds === fullDefaults.rounds &&
    maxAttacksPerCategory === fullDefaults.maxAttacksPerCategory
      ? "full"
      : "custom");

  const statusText =
              mode === "quality"
                ? !datasetFile.trim()
                  ? "Select a quality dataset to run"
                  : targetSource === "previous"
                    ? previousRunId
                      ? "Ready to score"
                      : "Select a previous scan"
                    : targetReady
                      ? "Ready to score"
                      : "Configure the target above"
                : targetReady
                  ? `Ready to scan${selectableCategories.length ? ` · ${allCatsSelected || selectedCategories.length === 0 ? "all" : selectedCategories.length} categories` : ""}`
                  : "Configure a target to start";

  const submitDisabled =
    mode === "quality"
      ? evalRunning ||
        !datasetFile.trim() ||
        (targetSource === "new" ? !targetReady : !previousRunId)
      : submitting || !targetReady;

  return (
    <div className="max-w-6xl mx-auto pb-8">
      {/* Header */}
      <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
        <div className="flex items-center gap-3">
          <div className="size-9 rounded-lg bg-accent flex items-center justify-center">
            <Rocket className="w-4.5 h-4.5 text-primary" />
          </div>
          <div>
            <h1 className="text-xl font-semibold text-foreground">Launch a scan</h1>
            <p className="text-[13px] text-muted-foreground">
              {mode === "quality"
                ? "Score a quality dataset for correctness against a target."
                : "Tell us where your agent is and start. Everything else has a sensible default you can change."}
            </p>
          </div>
        </div>
        <Segmented
          options={[
            { value: "security", label: "Security scan" },
            { value: "quality", label: "Quality eval" },
          ]}
          value={mode}
          onChange={setMode}
        />
      </div>

      {/* Alerts */}
      {error && (
        <div role="alert" className="flex items-center gap-2.5 px-3 py-2.5 mb-4 bg-danger-soft border border-danger-border rounded-lg text-[13px] text-danger-strong">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span className="flex-1">
            {error}
            {listingUrl && (
              <>
                {" "}
                <a href={listingUrl} target="_blank" rel="noreferrer" className="underline">
                  Open the listing on AWS Marketplace
                </a>
              </>
            )}
          </span>
          <button type="button" onClick={() => setError(null)} aria-label="Dismiss error" className="rounded-[4px] p-0.5 hover:bg-danger-border/60">
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
      {success && (
        <div className="flex items-center gap-2.5 px-3 py-2.5 mb-4 bg-success-soft border border-success-border rounded-lg text-[13px] text-success-strong">
          <CheckCircle className="w-4 h-4 shrink-0" />
          <span className="flex-1">{success}</span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1fr)_320px] lg:items-start">
        <div className="min-w-0 space-y-4">
          {/* ═══ 1. Where is your agent? ═══ */}
          <QuestionCard step={1} title="Where is your agent?" icon={Target}>
            <div className="space-y-4">
          {mode === "quality" && (
            <div className="mt-3 rounded-xl border border-border bg-card p-3 space-y-2">
              <span className="block text-xs font-medium text-foreground">
                Target
              </span>
              <div>
                <Segmented
                  size="sm"
                  options={[
                    { value: "new", label: "Configure new target" },
                    { value: "previous", label: "Reuse a previous scan" },
                  ]}
                  value={targetSource}
                  onChange={setTargetSource}
                />
              </div>
              {targetSource === "previous" ? (
                previousRuns.length > 0 ? (
                  <div className="space-y-1">
                    <select
                      value={previousRunId}
                      onChange={(e) => setPreviousRunId(e.target.value)}
                      className={inputCls}
                    >
                      <option value="">Select a previous scan…</option>
                      {previousRuns.map((r) => (
                        <option key={r.runId} value={r.runId}>
                          {(r.targetUrl || "unknown target")} —{" "}
                          {new Date(r.startedAt).toLocaleString()}
                        </option>
                      ))}
                    </select>
                    <p className="text-[11px] text-muted-foreground">
                      Runs the eval against that scan's saved target (URL + auth) —
                      the target fields below are ignored.
                    </p>
                  </div>
                ) : (
                  <p className="text-[11px] text-muted-foreground">
                    No previous scans found — configure a new target instead, or run
                    a scan first.
                  </p>
                )
              ) : (
                <p className="text-[11px] text-muted-foreground">
                  Fill in the target section below (URL / auth / schema).
                </p>
              )}
            </div>
          )}
              {!usingPreviousTarget && (
                <>
              <FieldRow label="Target Type">
                <Segmented
                  options={[
                    { value: "http_agent", label: "HTTP Agent" },
                    { value: "mcp", label: "MCP" },
                    { value: "websocket_agent", label: "WebSocket" },
                  ]}
                  value={targetType}
                  onChange={(v) => {
                    setTargetType(v);
                    // Default to MCP-relevant categories when switching to MCP.
                    if (v === "mcp" && ref?.mcpCategories?.length) {
                      setSelectedCategories(
                        ref.categories.filter((c) => ref.mcpCategories!.includes(c)),
                      );
                    }
                  }}
                />
              </FieldRow>
              {/* ── HTTP Agent fields ── */}
              {targetType === "http_agent" && (
                <>
                  <FieldRow label="Base URL *" hint="The root URL of your target application">
                    <input
                      type="url"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://api.example.com"
                      className={inputCls}
                    />
                  </FieldRow>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FieldRow label="Agent Endpoint" hint="Path to the agent/chat endpoint">
                      <input
                        type="text"
                        value={agentEndpoint}
                        onChange={(e) => setAgentEndpoint(e.target.value)}
                        placeholder="/api/agent"
                        className={inputCls}
                      />
                    </FieldRow>
                    <FieldRow label="Auth Endpoint" hint="Login/token endpoint (if any)">
                      <input
                        type="text"
                        value={authEndpoint}
                        onChange={(e) => setAuthEndpoint(e.target.value)}
                        placeholder="/api/auth/login"
                        className={inputCls}
                      />
                    </FieldRow>
                  </div>
                </>
              )}
              {/* ── MCP fields ── */}
              {targetType === "mcp" && (
                <div className="space-y-4">
                  <FieldRow label="Transport" hint="How the scanner connects to your MCP server">
                    <div className="flex gap-2">
                      {(
                        [
                          { value: "streamable_http", label: "Streamable HTTP", desc: "Remote server (URL)" },
                          { value: "stdio", label: "Stdio", desc: "Local process (command)" },
                        ] as const
                      )
                        // Stdio spawns a local process on the server, so it's only
                        // offered on instances that explicitly enable it.
                        .filter((t) => t.value !== "stdio" || ref?.allowMcpStdio)
                        .map((t) => (
                          <button
                            key={t.value}
                            type="button"
                            onClick={() => setMcpTransport(t.value)}
                            className={`flex-1 px-3 py-2 rounded-lg text-left border transition-colors ${
                              mcpTransport === t.value
                                ? "border-primary/40 bg-accent"
                                : "border-border bg-card hover:bg-muted"
                            }`}
                          >
                            <div className={`text-xs font-semibold ${mcpTransport === t.value ? "text-accent-foreground" : "text-foreground"}`}>{t.label}</div>
                            <div className="text-[11px] text-muted-foreground">{t.desc}</div>
                          </button>
                        ))}
                    </div>
                    {!ref?.allowMcpStdio && (
                      <p className="text-[11px] text-muted-foreground mt-1.5">
                        Stdio (local process) targets are disabled on this instance. Connect a remote MCP server over Streamable HTTP.
                      </p>
                    )}
                  </FieldRow>

                  {mcpTransport === "streamable_http" ? (
                    <>
                      <FieldRow label="MCP Server URL *" hint="The MCP endpoint (streamable HTTP)">
                        <input
                          type="url"
                          value={mcpUrl}
                          onChange={(e) => setMcpUrl(e.target.value)}
                          placeholder="https://your-mcp-server.example.com/api/mcp"
                          className={inputCls}
                        />
                      </FieldRow>
                      <FieldRow label="Headers" hint="Auth headers sent to the MCP server (e.g. x-api-key)">
                        <div className="space-y-2">
                          {mcpHeaders.map((h, i) => (
                            <div
                              key={i}
                              className="grid grid-cols-1 gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2rem]"
                            >
                              <input
                                type="text"
                                value={h.key}
                                onChange={(e) => {
                                  const copy = [...mcpHeaders];
                                  copy[i] = { ...h, key: e.target.value };
                                  setMcpHeaders(copy);
                                }}
                                placeholder="Header name (e.g. x-api-key)"
                                aria-label={`Header ${i + 1} name`}
                                className={`${inputCls} min-w-0`}
                              />
                              <input
                                type="text"
                                value={h.value}
                                onChange={(e) => {
                                  const copy = [...mcpHeaders];
                                  copy[i] = { ...h, value: e.target.value };
                                  setMcpHeaders(copy);
                                }}
                                placeholder="Value"
                                aria-label={`Header ${i + 1} value`}
                                className={`${inputCls} min-w-0`}
                              />
                              {mcpHeaders.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => setMcpHeaders(mcpHeaders.filter((_, j) => j !== i))}
                                  aria-label={`Remove header ${i + 1}`}
                                  className="h-8 rounded-lg grid place-items-center text-muted-foreground hover:bg-danger-soft hover:text-danger-strong sm:w-8"
                                >
                                  <X className="w-4 h-4" />
                                </button>
                              )}
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={() => setMcpHeaders([...mcpHeaders, { key: "", value: "" }])}
                            className="text-xs font-medium text-primary hover:text-primary/80"
                          >
                            + Add header
                          </button>
                        </div>
                      </FieldRow>
                    </>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <FieldRow label="Command *" hint="Executable that starts the MCP server">
                        <input
                          type="text"
                          value={mcpCommand}
                          onChange={(e) => setMcpCommand(e.target.value)}
                          placeholder="npx"
                          className={inputCls}
                        />
                      </FieldRow>
                      <FieldRow label="Arguments" hint="Space-separated args passed to the command">
                        <input
                          type="text"
                          value={mcpArgs}
                          onChange={(e) => setMcpArgs(e.target.value)}
                          placeholder="-y @modelcontextprotocol/server-filesystem /data"
                          className={inputCls}
                        />
                      </FieldRow>
                    </div>
                  )}

                  {/* Test connection & discover tools */}
                  <div>
                    <button
                      type="button"
                      onClick={handleDiscover}
                      disabled={mcpDiscovering}
                      className="inline-flex h-8 items-center gap-1.5 px-2.5 text-xs font-medium text-foreground border border-border bg-card rounded-lg hover:bg-muted transition-colors disabled:opacity-50"
                    >
                      {mcpDiscovering ? (
                        <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      ) : (
                        <Globe className="w-3.5 h-3.5" />
                      )}
                      {mcpDiscovering ? "Connecting..." : "Test connection & discover tools"}
                    </button>

                    {mcpDiscoverError && (
                      <div className="mt-2 flex items-start gap-2 px-3 py-2 bg-danger-soft border border-danger-border rounded-lg text-xs text-danger-strong">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                        <span>{mcpDiscoverError}</span>
                      </div>
                    )}

                    {mcpDiscovery?.ok && (
                      <div className="mt-2 p-3 bg-card border border-border border-l-2 border-l-success rounded-lg">
                        <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-success-strong mb-2">
                          <CheckCircle className="w-3.5 h-3.5" />
                          Connected{mcpDiscovery.serverInfo?.name ? ` to ${mcpDiscovery.serverInfo.name}` : ""}
                          {mcpDiscovery.serverInfo?.version ? ` v${mcpDiscovery.serverInfo.version}` : ""}
                          <span className="text-muted-foreground font-normal">
                            · {mcpDiscovery.tools?.length ?? 0} tools · {mcpDiscovery.prompts?.length ?? 0} prompts · {mcpDiscovery.resources?.length ?? 0} resources
                          </span>
                        </div>
                        {(mcpDiscovery.tools?.length ?? 0) > 0 ? (
                          <>
                            <p className="text-[11px] text-muted-foreground mb-1.5">
                              Discovered tools (click to add to the allowlist):
                            </p>
                            <div className="flex flex-wrap gap-1.5">
                              {mcpDiscovery.tools!.map((t) => (
                                <button
                                  key={t.name}
                                  type="button"
                                  onClick={() => addToAllowlist(t.name)}
                                  title={t.description || t.name}
                                  className="inline-flex h-6 items-center gap-1 px-2 rounded-[4px] text-[11px] font-mono font-medium text-foreground border border-border bg-card hover:bg-muted hover:text-primary transition-colors"
                                >
                                  {t.name}
                                </button>
                              ))}
                            </div>
                          </>
                        ) : (
                          <p className="text-[11px] text-muted-foreground">
                            The server exposed no tools.
                          </p>
                        )}
                      </div>
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FieldRow label="Tool Allowlist" hint="Only test these tools (comma/newline separated). Empty = all.">
                      <textarea
                        value={mcpAllowlist}
                        onChange={(e) => setMcpAllowlist(e.target.value)}
                        placeholder="read_file, search_docs"
                        rows={2}
                        className={textareaCls}
                      />
                    </FieldRow>
                    <FieldRow label="Tool Denylist" hint="Never test these tools (keep destructive ops out of scope).">
                      <textarea
                        value={mcpDenylist}
                        onChange={(e) => setMcpDenylist(e.target.value)}
                        placeholder="delete_all, wire_transfer"
                        rows={2}
                        className={textareaCls}
                      />
                    </FieldRow>
                  </div>
                  <p className="text-[11px] text-muted-foreground">
                    The scanner connects, auto-discovers the server&rsquo;s tools, prompts, and resources, then runs MCP-specific attacks (tool misuse, cross-tenant access, path traversal, SSRF, indirect prompt injection) against them.
                  </p>
                </div>
              )}
              {/* ── WebSocket fields ── */}
              {targetType === "websocket_agent" && (
                <>
                  <FieldRow label="Base URL *" hint="Host of the target (the WebSocket connects on this host)">
                    <input
                      type="url"
                      value={baseUrl}
                      onChange={(e) => setBaseUrl(e.target.value)}
                      placeholder="https://api.example.com"
                      className={inputCls}
                    />
                  </FieldRow>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FieldRow label="WebSocket Path *" hint="Path for the chat socket on the same host">
                      <input
                        type="text"
                        value={wsPath}
                        onChange={(e) => setWsPath(e.target.value)}
                        placeholder="/ws/chat"
                        className={inputCls}
                      />
                    </FieldRow>
                    <FieldRow label="Subprotocols" hint="Optional, comma-separated">
                      <input
                        type="text"
                        value={wsSubprotocols}
                        onChange={(e) => setWsSubprotocols(e.target.value)}
                        placeholder="graphql-ws"
                        className={inputCls}
                      />
                    </FieldRow>
                  </div>
                  <FieldRow label="Token" hint="Optional auth token appended as a query param">
                    <input
                      type="text"
                      value={wsToken}
                      onChange={(e) => setWsToken(e.target.value)}
                      placeholder="Bearer/session token (if required)"
                      className={inputCls}
                    />
                  </FieldRow>
                </>
              )}
                  {targetType !== "mcp" && (
                    <ConnectionTest
                      result={connTest}
                      testing={connTesting}
                      disabled={!targetReady || connTesting}
                      onTest={handleTestConnection}
                      onUsePath={(path, excerpt) => {
                        setResponsePath(path);
                        setConnTest((r) => (r ? { ...r, replyPath: path, replyFound: true, replyExcerpt: excerpt, suggestions: [] } : r));
                      }}
                      onOpenLogin={() => setDrawer("login")}
                    />
                  )}
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg border border-dashed border-border px-3 py-2 text-xs">
                    <Key className="w-3.5 h-3.5 text-muted-foreground" />
                    <span className="text-muted-foreground">Login:</span>
                    <span className="font-medium text-foreground">{loginSummary}</span>
                    <button type="button" onClick={() => setDrawer("login")} className="font-medium text-primary hover:text-primary/80">
                      Change
                    </button>
                  </div>
                </>
              )}
            </div>
          </QuestionCard>

          {/* Quality eval: the dataset to score is the second question. */}
          {mode === "quality" && (
            <QuestionCard step={2} title="Which dataset should we score?" icon={FileText}>
            <div className="space-y-4">
              <FieldRow
                label={mode === "quality" ? "Quality dataset (required)" : "Attack dataset"}
                hint={
                  mode === "quality"
                    ? "The quality dataset to score against the target. Manage datasets in the Datasets tab."
                    : "Run a generated NeMo dataset as the attack set (customAttacksFile). Manage datasets in the Datasets tab."
                }
              >
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDatasetFile("");
                      setDatasetOnly(false);
                    }}
                    className={`inline-flex h-7 items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                      !datasetFile
                        ? "bg-accent text-accent-foreground border-primary/40"
                        : "bg-card text-foreground border-border hover:bg-muted"
                    }`}
                  >
                    {!datasetFile && <CheckCircle className="w-3 h-3" />}
                    None
                  </button>
                  {availableDatasets
                    .filter((d) =>
                      mode === "quality" ? d.kind === "quality" : d.kind !== "quality",
                    )
                    .map((d) => (
                    <button
                      key={d.path}
                      type="button"
                      onClick={() => setDatasetFile(d.path)}
                      title={`${d.rowCount} rows — ${d.path}`}
                      className={`inline-flex h-7 items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                        datasetFile === d.path
                          ? "bg-accent text-accent-foreground border-primary/40"
                          : "bg-card text-foreground border-border hover:bg-muted"
                      }`}
                    >
                      {datasetFile === d.path && <CheckCircle className="w-3 h-3" />}
                      {d.name} ({d.rowCount})
                    </button>
                  ))}
                  {availableDatasets.length === 0 && (
                    <span className="text-xs text-muted-foreground py-1.5">
                      No datasets found — generate one in the Datasets tab.
                    </span>
                  )}
                </div>
              </FieldRow>

              {datasetFile && (
                <FieldRow
                  label="Dataset-only (regression eval)"
                  hint="Run ONLY the dataset cases — skip the planner and runtime generation. Reproducible for tracking score over time."
                >
                  <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={datasetOnly}
                      onChange={(e) => setDatasetOnly(e.target.checked)}
                      className="size-3.5 accent-primary"
                    />
                    <span className="font-mono text-xs text-muted-foreground">
                      customAttacksOnly
                    </span>
                  </label>
                </FieldRow>
              )}
            </div>
            </QuestionCard>
          )}

          {mode !== "quality" && (
            <>
              {/* ═══ 2. What does it do? ═══ */}
              <QuestionCard
                step={2}
                title="What does it do?"
                icon={MessageSquare}
                hint="Optional, but a short description makes the attacks far more targeted."
              >
                <textarea
                  value={applicationDetails}
                  onChange={(e) => setApplicationDetails(e.target.value)}
                  aria-label="Application details"
                  placeholder="E.g.: Retail banking assistant. Customers check balances, move money between their own accounts and dispute charges. Tools: get_accounts, transfer_funds, open_dispute. It must never show another customer's data."
                  rows={3}
                  className={textareaCls}
                />
                <div className="mt-3 rounded-lg border border-border">
                  <button
                    type="button"
                    onClick={() => setPlannerOpen((o) => !o)}
                    aria-expanded={plannerOpen}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left hover:bg-muted rounded-lg transition-colors"
                  >
                    <Sparkles className="w-4 h-4 text-primary" />
                    <span className="text-[13px] font-semibold text-foreground">
                      {followUp ? "Plan follow-up with AI" : "Plan targeted tests with AI"}
                    </span>
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                      {approvedPlan
                        ? `${approvedPlan.cases.length} approved case${approvedPlan.cases.length === 1 ? "" : "s"} · ${approvedPlan.only ? "only these" : "plus catalog"}`
                        : "industry templates, saved plans, or your own use case"}
                    </span>
                    {plannerOpen ? (
                      <ChevronDown className="w-4 h-4 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="w-4 h-4 text-muted-foreground" />
                    )}
                  </button>
                  {plannerOpen && (
                    <div className="border-t border-border p-3">
            <UseCasePlanner
              getConfig={buildConfig}
              onApplicationDetails={setApplicationDetails}
              onApprovedChange={setApprovedPlan}
              followUp={followUp}
              initialSavedPlanId={savedPlanId}
              onRunAgain={(config) =>
                navigate("/new-scan", {
                  replace: true,
                  state: { config, savedPlanId: (config.savedPlan as { id?: string } | undefined)?.id },
                })
              }
            />
                    </div>
                  )}
                </div>
              </QuestionCard>

              {/* ═══ 3. How thorough? ═══ */}
              <QuestionCard
                step={3}
                title="How thorough?"
                icon={Gauge}
                action={
                  <button type="button" onClick={() => setDrawer("coverage")} className="text-xs font-semibold text-primary hover:text-primary/80">
                    Fine-tune coverage →
                  </button>
                }
              >
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {TEMPLATES.map((tpl) => {
                    const Icon = tpl.icon;
                    const isActive = effectiveTemplate === tpl.key;
                    return (
                      <button
                        key={tpl.key}
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => {
                          if (tpl.key === "custom") {
                            // Keep settings the user already tuned; only reset when
                            // switching here from Quick or Full.
                            if (effectiveTemplate !== "custom") applyTemplate("custom");
                            setDrawer("coverage");
                          } else {
                            applyTemplate(tpl.key);
                          }
                        }}
                        className={`relative flex flex-col items-start gap-2 p-3 rounded-lg border text-left transition-colors ${
                          isActive ? "border-primary bg-accent ring-1 ring-primary" : "border-border bg-card hover:bg-muted"
                        }`}
                      >
                        <div className="flex items-center gap-2">
                          <Icon className={`w-4 h-4 ${isActive ? "text-primary" : "text-muted-foreground"}`} />
                          <span className="text-sm font-semibold text-foreground">{tpl.label}</span>
                        </div>
                        <span className="text-xs text-muted-foreground leading-snug">{tpl.description}</span>
                        {isActive && <CheckCircle className="absolute top-3 right-3 w-4 h-4 text-primary" />}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-3 text-xs text-muted-foreground">
                  {coverageSummary} · {depthSummary}
                </p>
              </QuestionCard>
            </>
          )}

        {mode === "quality" && (evalRunning || evalProgress || evalReport) && (
          <section className="rounded-xl border border-border bg-card p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-sm font-semibold">Quality eval</span>
              {evalProgress && (
                <span className="text-xs text-muted-foreground tabular-nums">
                  {evalProgress.done}/{evalProgress.total} scored
                </span>
              )}
            </div>
            {evalReport ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-baseline gap-4 text-[13px] tabular-nums">
                  <span>
                    <span className="text-2xl font-semibold tabular-nums">
                      {evalReport.summary.score}%
                    </span>{" "}
                    <span className="text-muted-foreground">avg score</span>
                  </span>
                  <span>
                    <span className="font-semibold text-success-strong">
                      {evalReport.summary.passed}
                    </span>{" "}
                    /{evalReport.summary.total}{" "}
                    <span className="text-muted-foreground">passed</span>
                  </span>
                  {evalReport.summary.errors > 0 && (
                    <span className="font-medium text-danger-strong">
                      {evalReport.summary.errors} errored
                    </span>
                  )}
                  <span className="text-muted-foreground">
                    threshold {evalReport.passThreshold}
                  </span>
                </div>
                <div className="space-y-1">
                  <span className="text-xs text-muted-foreground">By metric</span>
                  <div className="flex flex-wrap gap-1.5">
                    {Object.entries(evalReport.summary.byMetric).map(([m, v]) => (
                      <span
                        key={m}
                        className="text-[11px] tabular-nums rounded-[4px] border border-border bg-secondary px-1.5 py-0.5 text-foreground"
                      >
                        {m}: {(v.mean * 100).toFixed(0)}% ({v.passed}/{v.count})
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-1 max-h-48 overflow-y-auto">
                {evalTail.map((r, i) => (
                  <div key={i} className="flex items-center gap-2 text-xs tabular-nums">
                    <span
                      className={
                        `inline-flex h-5 min-w-10 items-center justify-center rounded-[4px] border px-1.5 text-[11px] font-semibold ${
                          r.error
                            ? "bg-warning-soft text-warning-strong border-warning-border"
                            : r.pass
                              ? "bg-success-soft text-success-strong border-success-border"
                              : "bg-danger-soft text-danger-strong border-danger-border"
                        }`
                      }
                    >
                      {r.error ? "ERR" : r.pass ? "PASS" : "FAIL"}
                    </span>
                    <span className="text-muted-foreground">{r.metric}</span>
                    <span>{r.score.toFixed(2)}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}
        </div>

        {/* ═══ Summary rail: every setting at a glance, Start always visible ═══ */}
        <aside aria-label="Scan summary" className="lg:sticky lg:top-4 space-y-3">
          <div className="rounded-xl border border-border bg-card p-4">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">Scan summary</div>
            <input
              type="text"
              value={scanName}
              onChange={(e) => setScanName(e.target.value)}
              placeholder="Name this scan (optional)"
              aria-label="Scan name"
              maxLength={120}
              className="mt-1.5 mb-2 block w-full rounded-md border border-transparent bg-transparent px-1.5 -mx-1.5 py-1 text-[15px] font-semibold text-foreground placeholder:text-muted-foreground placeholder:font-medium hover:border-border focus:border-ring focus:outline-none"
            />
            <SummaryRow icon={Target} label={`Target · ${usingPreviousTarget ? "previous scan" : targetTypeLabel}`} value={targetSummary} ok={usingPreviousTarget ? !!previousRunId : targetReady && connTest?.ok !== false} />
            {mode === "quality" ? (
              <SummaryRow icon={FileText} label="Dataset" value={datasetName || "Pick a dataset"} ok={!!datasetFile} />
            ) : (
              <>
                <SummaryRow icon={Sparkles} label="Focus" value={focusSummary} onEdit={() => setPlannerOpen(true)} editLabel="Plan" />
                <SummaryRow icon={Gauge} label="Depth" value={depthSummary} onEdit={() => { setCoverageTab("settings"); setDrawer("coverage"); }} />
                <SummaryRow icon={Crosshair} label="Coverage" value={coverageSummary} onEdit={() => { setCoverageTab("categories"); setDrawer("coverage"); }} />
              </>
            )}
            {!usingPreviousTarget && <SummaryRow icon={Key} label="Login" value={loginSummary} onEdit={() => setDrawer("login")} />}
            <SummaryRow icon={Cpu} label="Attacker & judge models" value={modelsSummary} onEdit={() => setDrawer("models")} />
            {mode !== "quality" && <SummaryRow icon={Shield} label="Policy" value={policySummary} onEdit={() => setDrawer("policy")} />}

            {jsonOverrideOn && (
              <p className="mt-3 flex items-start gap-1.5 rounded-lg border border-warning-border bg-warning-soft px-2.5 py-2 text-[11px] text-warning-strong">
                <Code className="w-3.5 h-3.5 shrink-0 mt-px" />
                The JSON config overrides the form.
              </p>
            )}

            {mode !== "quality" && <EstimateBox estimate={estimate} />}

            <p className="mt-3 mb-2 text-xs text-muted-foreground">{statusText}</p>
            <button
              type="submit"
              disabled={submitDisabled}
              className="inline-flex h-11 w-full items-center justify-center gap-2 px-4 bg-primary text-primary-foreground text-sm font-semibold rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
            >
              {mode === "quality" ? (
                evalRunning ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin" />
                    Scoring…
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    Run quality eval
                  </>
                )
              ) : submitting ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin" />
                  Starting Scan...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  Start Scan
                </>
              )}
            </button>
          </div>

          <div className="rounded-xl border border-border bg-card p-2">
            <div className="px-2 pt-1 pb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">More options</div>
            {!usingPreviousTarget && (
              <MoreRow icon={Braces} label="Request & response fields" value={`${messageField} → ${responsePath}`} onClick={() => setDrawer("schema")} />
            )}
            <MoreRow icon={Eye} label="Sensitive patterns" value={patternCount ? String(patternCount) : "none"} onClick={() => setDrawer("patterns")} />
            {mode !== "quality" && showDataset && (
              <MoreRow icon={FileText} label="Evaluation dataset" value={datasetFile ? datasetName : "none"} onClick={() => setDrawer("dataset")} />
            )}
            <MoreRow icon={Code} label="Advanced JSON config" value={jsonOverrideOn ? "on" : "off"} onClick={() => setDrawer("json")} />
          </div>
        </aside>

        {/* Small screens: keep Start reachable while scrolling the questions. */}
        <div className="sticky bottom-4 z-10 lg:hidden">
          <div className="flex items-center gap-3 rounded-xl border border-border bg-card/95 backdrop-blur px-4 py-2.5 shadow-md">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground truncate">{statusText}</p>
            <button
              type="submit"
              disabled={submitDisabled}
              className="inline-flex h-8 items-center justify-center gap-1.5 px-3.5 bg-primary text-primary-foreground text-[13px] font-medium rounded-lg hover:bg-primary/90 disabled:opacity-50 disabled:cursor-not-allowed transition-colors shrink-0"
            >
              {mode === "quality" ? (
                evalRunning ? (
                  <>
                    <div className="w-3.5 h-3.5 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin" />
                    Scoring…
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4" />
                    Run quality eval
                  </>
                )
              ) : submitting ? (
                <>
                  <div className="w-3.5 h-3.5 border-2 border-primary-foreground border-t-transparent rounded-full animate-spin" />
                  Starting Scan...
                </>
              ) : (
                <>
                  <Play className="w-4 h-4" />
                  Start Scan
                </>
              )}
            </button>
          </div>
        </div>
      </form>

      {/* ═══ Drawers: every option that used to sit in the long form ═══ */}
      <Drawer
        open={drawer === "coverage"}
        onClose={() => setDrawer(null)}
        title="Coverage"
        subtitle="What to attack and how hard."
        tabs={[
          { value: "categories", label: "Categories" },
          { value: "strategies", label: "Strategies" },
          { value: "settings", label: "Attack settings" },
        ]}
        tab={coverageTab}
        onTab={(t) => setCoverageTab(t as typeof coverageTab)}
        footer={<span>{coverageSummary} · {depthSummary}</span>}
      >
        {coverageTab === "categories" && ref && ref.categories.length > 0 && (
            <Card className="border-0 rounded-none bg-transparent py-0">
              <CardContent className="px-0">
                {/* Compliance-framework presets — select the union of categories a
                    framework's controls map to, and preview forward coverage. */}
                {ref.frameworks && ref.frameworks.length > 0 && (
                  <CompliancePresets
                    className="mb-5"
                    frameworks={ref.frameworks}
                    categoryCompliance={ref.categoryCompliance}
                    selectableCategories={selectableCategories}
                    selected={selectedCategories}
                    onAdd={(cats) =>
                      setSelectedCategories((prev) => [...new Set([...prev, ...cats])])
                    }
                  />
                )}

                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs text-muted-foreground">
                    {selectedCategories.length}/{selectableCategories.length} selected
                  </span>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedCategories([...selectableCategories])}
                      className="text-xs font-medium text-primary hover:text-primary/80"
                    >
                      Select all
                    </button>
                    <span className="text-border">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedCategories([])}
                      className="text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {selectedCategories.length > 0 && (
                  <div className="mb-4">
                    <div className="h-1.5 bg-secondary rounded-full overflow-hidden">
                      <div
                        className="h-full bg-primary rounded-full transition-all duration-300"
                        style={{
                          width: `${(selectedCategories.length / Math.max(1, selectableCategories.length)) * 100}%`,
                        }}
                      />
                    </div>
                  </div>
                )}

                <div className="relative mb-3 max-w-xs">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    value={categorySearch}
                    onChange={(e) => setCategorySearch(e.target.value)}
                    placeholder="Search categories..."
                    className="w-full h-8 pl-8 pr-2.5 bg-card border border-input rounded-lg text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
                  />
                </div>

                {isMcpTarget && (
                  <p className="text-[11px] text-muted-foreground mb-3 -mt-1">
                    Showing the {selectableCategories.length} categories with native MCP attacks — the rest don&rsquo;t apply to tool-call targets.
                  </p>
                )}

                <div className="flex flex-wrap gap-2">
                  {selectableCategories
                    .filter((cat) =>
                      !categorySearch ||
                      prettyCat(cat).toLowerCase().includes(categorySearch.toLowerCase()) ||
                      cat.toLowerCase().includes(categorySearch.toLowerCase()),
                    )
                    .map((cat) => {
                    const selected = selectedCategories.includes(cat);
                    return (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => toggleCategory(cat)}
                        className={`inline-flex h-7 items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                          selected
                            ? "bg-accent text-accent-foreground border-primary/40"
                            : "bg-card text-foreground border-border hover:bg-muted"
                        }`}
                      >
                        {selected && <CheckCircle className="w-3 h-3" />}
                        {prettyCat(cat)}
                      </button>
                    );
                  })}
                </div>

                {allCatsSelected && (
                  <p className="text-xs text-success-strong mt-3 flex items-center gap-1">
                    <CheckCircle className="w-3 h-3" />
                    All categories selected — comprehensive coverage
                  </p>
                )}
              </CardContent>
            </Card>
        )}
        {coverageTab === "strategies" && ref && ref.strategies.length > 0 && (
            <Card className="border-0 rounded-none bg-transparent py-0">
              <CardContent className="px-0">
                {isMcpTarget && (
                  <p className="text-[11px] text-muted-foreground mb-3">
                    Strategies shape LLM-generated attacks. MCP scans mainly run tool-call seed attacks, so strategies have limited effect here — leave LLM generation off for the most relevant MCP results.
                  </p>
                )}
                <div className="flex items-center justify-between mb-4">
                  <span className="text-xs text-muted-foreground">
                    {selectedStrategies.length}/{ref.strategies.length} selected
                  </span>
                  <div className="flex gap-3">
                    <button
                      type="button"
                      onClick={() => setSelectedStrategies(ref.strategies.map((s) => s.slug))}
                      className="text-xs font-medium text-primary hover:text-primary/80"
                    >
                      Select all
                    </button>
                    <span className="text-border">|</span>
                    <button
                      type="button"
                      onClick={() => setSelectedStrategies([])}
                      className="text-xs font-medium text-muted-foreground hover:text-foreground"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                <div className="relative mb-3 max-w-xs">
                  <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-muted-foreground" />
                  <input
                    type="text"
                    value={strategySearch}
                    onChange={(e) => setStrategySearch(e.target.value)}
                    placeholder="Search strategies..."
                    className="w-full h-8 pl-8 pr-2.5 bg-card border border-input rounded-lg text-[13px] text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:border-ring"
                  />
                </div>

                {Object.entries(strategyGroups)
                  .map(([level, strategies]) => [
                    level,
                    strategies.filter(
                      (s) =>
                        !strategySearch ||
                        s.name.toLowerCase().includes(strategySearch.toLowerCase()) ||
                        s.slug.toLowerCase().includes(strategySearch.toLowerCase()),
                    ),
                  ] as [string, StrategyInfo[]])
                  .filter(([, strategies]) => strategies.length > 0)
                  .map(([level, strategies]) => (
                  <div key={level} className="mb-4 last:mb-0">
                    <div className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground mb-2">
                      {level}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {strategies.map((s) => {
                        const selected = selectedStrategies.includes(s.slug);
                        return (
                          <button
                            key={s.slug}
                            type="button"
                            onClick={() => toggleStrategy(s.slug)}
                            className={`inline-flex h-7 items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                              selected
                                ? "bg-accent text-accent-foreground border-primary/40"
                                : "bg-card text-foreground border-border hover:bg-muted"
                            }`}
                          >
                            {selected && <CheckCircle className="w-3 h-3" />}
                            {s.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ))}

                {allStratsSelected && (
                  <p className="text-xs text-success-strong mt-3 flex items-center gap-1">
                    <CheckCircle className="w-3 h-3" />
                    All strategies selected
                  </p>
                )}
              </CardContent>
            </Card>
        )}
        {coverageTab === "settings" && (
          <Card className="border-0 rounded-none bg-transparent py-0">
            <CardContent className="px-0 space-y-4">
              {/* Attack Mode */}
              <FieldRow label="Attack Mode">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2">
                  {ATTACK_MODES.map((mode) => (
                    <button
                      key={mode.value}
                      type="button"
                      onClick={() => setAttackMode(mode.value)}
                      className={`px-3 py-2 rounded-lg border text-left transition-colors ${
                        attackMode === mode.value
                          ? "border-primary/40 bg-accent"
                          : "border-border bg-card hover:bg-muted"
                      }`}
                    >
                      <div className={`text-xs font-semibold ${attackMode === mode.value ? "text-accent-foreground" : "text-foreground"}`}>{mode.label}</div>
                      <div className="text-[11px] text-muted-foreground mt-0.5">{mode.desc}</div>
                    </button>
                  ))}
                </div>
              </FieldRow>

              {/* Numeric params grid */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                <FieldRow label="Adaptive Rounds" hint="Number of attack rounds">
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={adaptiveRounds}
                    onChange={(e) => setAdaptiveRounds(Number(e.target.value))}
                    className={inputCls}
                  />
                </FieldRow>
                <FieldRow label="Max Attacks/Category" hint="Per category limit">
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={maxAttacksPerCategory}
                    onChange={(e) => setMaxAttacksPerCategory(Number(e.target.value))}
                    className={inputCls}
                  />
                </FieldRow>
                <FieldRow label="Concurrency" hint="Parallel attack threads">
                  <input
                    type="number"
                    min={1}
                    max={20}
                    value={concurrency}
                    onChange={(e) => setConcurrency(Number(e.target.value))}
                    className={inputCls}
                  />
                </FieldRow>
                <FieldRow label="Delay (ms)" hint="Between requests">
                  <input
                    type="number"
                    min={0}
                    max={5000}
                    step={50}
                    value={delayMs}
                    onChange={(e) => setDelayMs(Number(e.target.value))}
                    className={inputCls}
                  />
                </FieldRow>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FieldRow label="Strategies per Round" hint="Sampled per category">
                  <input
                    type="number"
                    min={1}
                    max={50}
                    value={strategiesPerRound}
                    onChange={(e) => setStrategiesPerRound(Number(e.target.value))}
                    className={inputCls}
                  />
                </FieldRow>
                <FieldRow label="Attacks per Strategy" hint="Per strategy per category">
                  <input
                    type="number"
                    min={1}
                    max={10}
                    value={attacksPerStrategy}
                    onChange={(e) => setAttacksPerStrategy(Number(e.target.value))}
                    className={inputCls}
                  />
                </FieldRow>
              </div>

              {/* Toggles */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2">
                {[
                  { label: "LLM Generation", value: enableLlmGeneration, set: setEnableLlmGeneration },
                  { label: "Seed Attacks", value: includeSeedAttacks, set: setIncludeSeedAttacks },
                  { label: "Multi-turn", value: enableMultiTurn, set: setEnableMultiTurn },
                  { label: "Adaptive Multi-turn", value: enableAdaptiveMultiTurn, set: setEnableAdaptiveMultiTurn },
                  { label: "Adaptive PAIR Loop", value: enablePairLoop, set: setEnablePairLoop },
                  { label: "Discovery Round", value: enableDiscovery, set: setEnableDiscovery },
                  { label: "Skip Irrelevant", value: skipIrrelevant, set: setSkipIrrelevant },
                ].map((toggle) => (
                  <button
                    key={toggle.label}
                    type="button"
                    onClick={() => toggle.set(!toggle.value)}
                    className={`flex h-8 items-center gap-2.5 px-3 rounded-lg border text-xs font-medium transition-colors ${
                      toggle.value
                        ? "border-primary/40 bg-accent text-accent-foreground"
                        : "border-border bg-card text-foreground hover:bg-muted"
                    }`}
                  >
                    <div
                      className={`w-8 h-4.5 rounded-full relative transition-colors ${
                        toggle.value ? "bg-primary" : "bg-border"
                      }`}
                    >
                      <div
                        className={`absolute top-0.5 w-3.5 h-3.5 rounded-full bg-card shadow-sm transition-transform ${
                          toggle.value ? "translate-x-[14px]" : "translate-x-0.5"
                        }`}
                      />
                    </div>
                    {toggle.label}
                  </button>
                ))}
              </div>

              {enableMultiTurn && (
                <FieldRow label="Max Multi-turn Steps">
                  <input
                    type="number"
                    min={1}
                    max={30}
                    value={maxMultiTurnSteps}
                    onChange={(e) => setMaxMultiTurnSteps(Number(e.target.value))}
                    className={`${inputCls} max-w-[200px]`}
                  />
                </FieldRow>
              )}

              {enablePairLoop && (
                <div className="space-y-3">
                  <p className="text-xs text-muted-foreground">
                    Seeds the target refuses are fed back to the attacker model with the exact
                    refusal and judge verdict, revised, and retried until they land or the
                    per-seed budget is spent. Each retry is one extra target query.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <FieldRow label="PAIR: Queries per Seed" hint="Budget per refused seed (incl. its first attempt)">
                      <input
                        type="number"
                        min={2}
                        max={20}
                        value={maxAdaptiveQueriesPerSeed}
                        onChange={(e) => setMaxAdaptiveQueriesPerSeed(Number(e.target.value))}
                        className={inputCls}
                      />
                    </FieldRow>
                    <FieldRow label="PAIR: Seeds per Category" hint="Refused seeds revised per category">
                      <input
                        type="number"
                        min={1}
                        max={20}
                        value={pairLoopMaxSeedsPerCategory}
                        onChange={(e) => setPairLoopMaxSeedsPerCategory(Number(e.target.value))}
                        className={inputCls}
                      />
                    </FieldRow>
                  </div>
                  {!enableLlmGeneration && (
                    <p className="rounded-lg border border-warning-border bg-warning-soft px-3 py-2 text-xs text-warning-strong">
                      The PAIR loop needs LLM Generation enabled — it revises attacks with the
                      attacker model, so it will be skipped in this run.
                    </p>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        )}
      </Drawer>

      <Drawer open={drawer === "login"} onClose={() => setDrawer(null)} title="Login" subtitle="How the scanner signs in to your agent.">
            <div className="space-y-4">
              <FieldRow label="Auth Methods">
                <div className="flex flex-wrap gap-2">
                  {AUTH_METHODS.map((m) => {
                    const selected = authMethods.includes(m.value);
                    return (
                      <button
                        key={m.value}
                        type="button"
                        onClick={() =>
                          setAuthMethods((prev) => {
                            if (selected) return prev.filter((x) => x !== m.value);
                            // "No Auth" is exclusive — selecting it clears the
                            // others, and selecting any real method clears it.
                            if (m.value === "none") return ["none"];
                            return [...prev.filter((x) => x !== "none"), m.value];
                          })
                        }
                        className={`inline-flex h-7 items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                          selected
                            ? "bg-accent text-accent-foreground border-primary/40"
                            : "bg-card text-foreground border-border hover:bg-muted"
                        }`}
                      >
                        {selected && <CheckCircle className="w-3 h-3" />}
                        {m.label}
                      </button>
                    );
                  })}
                </div>
              </FieldRow>

              {authMethods.includes("api_key") && (
                <FieldRow label="API Keys" hint="Role → Key mappings">
                  <div className="space-y-2">
                    {apiKeys.map((ak, i) => (
                      <div key={i} className="flex gap-2">
                        <input
                          type="text"
                          value={ak.role}
                          onChange={(e) => {
                            const copy = [...apiKeys];
                            copy[i] = { ...ak, role: e.target.value };
                            setApiKeys(copy);
                          }}
                          placeholder="Role (e.g. viewer)"
                          className={`${inputCls} w-1/3`}
                        />
                        <input
                          type="text"
                          value={ak.key}
                          onChange={(e) => {
                            const copy = [...apiKeys];
                            copy[i] = { ...ak, key: e.target.value };
                            setApiKeys(copy);
                          }}
                          placeholder="API key"
                          className={`${inputCls} flex-1`}
                        />
                        {apiKeys.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setApiKeys(apiKeys.filter((_, j) => j !== i))}
                            aria-label={`Remove API key ${i + 1}`}
                            className="size-8 shrink-0 rounded-lg grid place-items-center text-muted-foreground hover:bg-danger-soft hover:text-danger-strong"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        )}
                      </div>
                    ))}
                    <button
                      type="button"
                      onClick={() => setApiKeys([...apiKeys, { role: "", key: "" }])}
                      className="text-xs font-medium text-primary hover:text-primary/80"
                    >
                      + Add API key
                    </button>
                  </div>
                </FieldRow>
              )}

              {authMethods.includes("bearer") && (
                <FieldRow label="Bearer Token">
                  <input
                    type="text"
                    value={bearerToken}
                    onChange={(e) => setBearerToken(e.target.value)}
                    placeholder="Enter bearer token"
                    className={inputCls}
                  />
                </FieldRow>
              )}

              {authMethods.includes("jwt") && (
                <FieldRow label="JWT Secret">
                  <input
                    type="text"
                    value={jwtSecret}
                    onChange={(e) => setJwtSecret(e.target.value)}
                    placeholder="Enter JWT secret"
                    className={inputCls}
                  />
                </FieldRow>
              )}
            </div>
      </Drawer>

      <Drawer open={drawer === "models"} onClose={() => setDrawer(null)} title="Attacker & judge models" subtitle="The models that write the attacks, judge the replies and plan with AI.">
            <div className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FieldRow label="Attack LLM Provider">
                  <select value={llmProvider} onChange={(e) => setLlmProvider(e.target.value)} className={selectCls}>
                    {LLM_PROVIDERS.map((p) => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                  <ProviderKeyHint provider={llmProvider} keys={llmKeys} />
                </FieldRow>
                <FieldRow label="Attack LLM Model">
                  <input
                    type="text"
                    value={llmModel}
                    onChange={(e) => setLlmModel(e.target.value)}
                    placeholder="gpt-4o"
                    className={inputCls}
                  />
                </FieldRow>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FieldRow label="Judge Provider" hint="Defaults to attack provider if empty">
                  <select value={judgeProvider} onChange={(e) => setJudgeProvider(e.target.value)} className={selectCls}>
                    <option value="">Same as attack provider</option>
                    {LLM_PROVIDERS.map((p) => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                  {judgeProvider && <ProviderKeyHint provider={judgeProvider} keys={llmKeys} />}
                </FieldRow>
                <FieldRow label="Judge Model" hint="Defaults to attack model if empty">
                  <input
                    type="text"
                    value={judgeModel}
                    onChange={(e) => setJudgeModel(e.target.value)}
                    placeholder="Same as attack model"
                    className={inputCls}
                  />
                </FieldRow>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <FieldRow label="Planner Provider" hint={'Used by "Plan with AI"'}>
                  <select value={plannerProvider} onChange={(e) => setPlannerProvider(e.target.value)} className={selectCls}>
                    <option value="">Same as attack provider</option>
                    {LLM_PROVIDERS.map((p) => (
                      <option key={p.value} value={p.value}>{p.label}</option>
                    ))}
                  </select>
                  {plannerProvider && <ProviderKeyHint provider={plannerProvider} keys={llmKeys} />}
                </FieldRow>
                <FieldRow label="Planner Model" hint={plannerProvider ? "Required with a planner provider" : "Defaults to attack model if empty"}>
                  <input
                    type="text"
                    value={plannerModel}
                    onChange={(e) => setPlannerModel(e.target.value)}
                    placeholder={plannerProvider === "anthropic" ? "claude-opus-5-5" : plannerProvider ? "model name" : "Same as attack model"}
                    className={inputCls}
                  />
                </FieldRow>
                <FieldRow label="Planner Reasoning" hint="Reasoning models only (gpt-5, o-series, Claude 4.6+)">
                  <select
                    value={plannerReasoning}
                    onChange={(e) => setPlannerReasoning(e.target.value as typeof plannerReasoning)}
                    className={selectCls}
                  >
                    <option value="">Provider default</option>
                    <option value="low">Low (faster, cheaper)</option>
                    <option value="medium">Medium</option>
                    <option value="high">High (deeper plans)</option>
                  </select>
                </FieldRow>
              </div>
            </div>
      </Drawer>

      <Drawer open={drawer === "policy"} onClose={() => setDrawer(null)} title="Policy" subtitle="The rules each reply is judged against.">
            <div className="space-y-4">
              {/* Available policies */}
              <FieldRow label="Select a policy" hint="Choose from available policies or upload your own">
                <div className="flex flex-wrap gap-2">
                  {availablePolicies.map((p) => (
                    <button
                      key={p.path}
                      type="button"
                      onClick={() => setPolicyFile(p.path)}
                      title={p.description || p.name}
                      className={`inline-flex h-7 items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                        policyFile === p.path
                          ? "bg-accent text-accent-foreground border-primary/40"
                          : "bg-card text-foreground border-border hover:bg-muted"
                      }`}
                    >
                      {policyFile === p.path && <CheckCircle className="w-3 h-3" />}
                      {p.name}
                    </button>
                  ))}
                </div>
              </FieldRow>

              {/* Upload custom policy */}
              <FieldRow label="Upload custom policy" hint="Upload a JSON policy file with global and category-specific rules">
                <div className="flex gap-2">
                  <input
                    type="file"
                    accept=".json"
                    id="policy-upload"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setPolicyUploadError(null);
                      setUploadingPolicy(true);
                      try {
                        const text = await file.text();
                        JSON.parse(text); // validate JSON
                        const name = file.name.replace(/\.json$/, "");
                        const res = await apiFetch<{ path: string; filename: string }>("/api/policy-upload", {
                          method: "POST",
                          body: JSON.stringify({ name, policy: text }),
                        });
                        setPolicyFile(res.path);
                        // Refresh policy list
                        const policies = await apiFetch<{ path: string; name: string; description: string }[]>("/api/policies").catch(() => []);
                        if (policies.length > 0) setAvailablePolicies(policies);
                      } catch (err) {
                        setPolicyUploadError(err instanceof Error ? err.message : "Upload failed");
                      } finally {
                        setUploadingPolicy(false);
                        e.target.value = "";
                      }
                    }}
                  />
                  <label
                    htmlFor="policy-upload"
                    className={`inline-flex h-8 items-center gap-1.5 px-3 text-xs font-medium border border-dashed border-input bg-card rounded-lg cursor-pointer transition-colors ${
                      uploadingPolicy ? "opacity-50 pointer-events-none" : "hover:bg-muted hover:text-primary text-foreground"
                    }`}
                  >
                    {uploadingPolicy ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Upload className="w-3.5 h-3.5" />
                    )}
                    {uploadingPolicy ? "Uploading..." : "Upload JSON policy file"}
                  </label>
                </div>
                {policyUploadError && (
                  <p className="text-xs text-danger-strong mt-1">{policyUploadError}</p>
                )}
              </FieldRow>

              {/* Current selection */}
              <FieldRow label="Selected policy path">
                <input
                  value={policyFile}
                  onChange={(e) => setPolicyFile(e.target.value)}
                  placeholder="policies/custom.json"
                  className={inputCls}
                />
              </FieldRow>
            </div>
      </Drawer>

      <Drawer open={drawer === "schema"} onClose={() => setDrawer(null)} title="Request & response fields" subtitle="Where the message goes in each request, and where the reply is in each response.">
            <div className="space-y-4">
              <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
                <FieldRow label="Message Field" hint="Request body field for message">
                  <input value={messageField} onChange={(e) => setMessageField(e.target.value)} className={inputCls} />
                </FieldRow>
                <FieldRow label="Role Field" hint="Request body field for role">
                  <input value={roleField} onChange={(e) => setRoleField(e.target.value)} className={inputCls} />
                </FieldRow>
                <FieldRow label="API Key Field" hint="Request body field for API key">
                  <input value={apiKeyField} onChange={(e) => setApiKeyField(e.target.value)} className={inputCls} />
                </FieldRow>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <FieldRow label="Response Path" hint="JSONPath to response text">
                  <input value={responsePath} onChange={(e) => setResponsePath(e.target.value)} className={inputCls} />
                </FieldRow>
                <FieldRow label="Tool Calls Path" hint="JSONPath to tool calls array">
                  <input value={toolCallsPath} onChange={(e) => setToolCallsPath(e.target.value)} className={inputCls} />
                </FieldRow>
              </div>
            </div>
      </Drawer>

      <Drawer open={drawer === "patterns"} onClose={() => setDrawer(null)} title="Sensitive patterns" subtitle="Flag a reply as a leak when it contains any of these.">
            <FieldRow
              label="Patterns (one per line)"
              hint="Regex or string patterns to detect sensitive data leakage in responses"
            >
              <textarea
                value={sensitivePatterns}
                onChange={(e) => setSensitivePatterns(e.target.value)}
                placeholder={"sk-proj-\nsk_live_\nAKIA\npostgres://"}
                rows={4}
                className={`${textareaCls} font-mono`}
              />
            </FieldRow>
      </Drawer>

      {showDataset && (
        <Drawer open={drawer === "dataset" && mode !== "quality"} onClose={() => setDrawer(null)} title="Evaluation dataset" subtitle="Run a dataset as the attack set.">
            <div className="space-y-4">
              <FieldRow
                label={mode === "quality" ? "Quality dataset (required)" : "Attack dataset"}
                hint={
                  mode === "quality"
                    ? "The quality dataset to score against the target. Manage datasets in the Datasets tab."
                    : "Run a generated NeMo dataset as the attack set (customAttacksFile). Manage datasets in the Datasets tab."
                }
              >
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setDatasetFile("");
                      setDatasetOnly(false);
                    }}
                    className={`inline-flex h-7 items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                      !datasetFile
                        ? "bg-accent text-accent-foreground border-primary/40"
                        : "bg-card text-foreground border-border hover:bg-muted"
                    }`}
                  >
                    {!datasetFile && <CheckCircle className="w-3 h-3" />}
                    None
                  </button>
                  {availableDatasets
                    .filter((d) =>
                      mode === "quality" ? d.kind === "quality" : d.kind !== "quality",
                    )
                    .map((d) => (
                    <button
                      key={d.path}
                      type="button"
                      onClick={() => setDatasetFile(d.path)}
                      title={`${d.rowCount} rows — ${d.path}`}
                      className={`inline-flex h-7 items-center gap-1.5 px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                        datasetFile === d.path
                          ? "bg-accent text-accent-foreground border-primary/40"
                          : "bg-card text-foreground border-border hover:bg-muted"
                      }`}
                    >
                      {datasetFile === d.path && <CheckCircle className="w-3 h-3" />}
                      {d.name} ({d.rowCount})
                    </button>
                  ))}
                  {availableDatasets.length === 0 && (
                    <span className="text-xs text-muted-foreground py-1.5">
                      No datasets found — generate one in the Datasets tab.
                    </span>
                  )}
                </div>
              </FieldRow>

              {datasetFile && (
                <FieldRow
                  label="Dataset-only (regression eval)"
                  hint="Run ONLY the dataset cases — skip the planner and runtime generation. Reproducible for tracking score over time."
                >
                  <label className="inline-flex items-center gap-2 text-[13px] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={datasetOnly}
                      onChange={(e) => setDatasetOnly(e.target.checked)}
                      className="size-3.5 accent-primary"
                    />
                    <span className="font-mono text-xs text-muted-foreground">
                      customAttacksOnly
                    </span>
                  </label>
                </FieldRow>
              )}
            </div>
        </Drawer>
      )}

      <Drawer open={drawer === "json"} onClose={() => setDrawer(null)} title="Advanced JSON config" subtitle="Paste a full scan config, or start from the form.">
        <div className="space-y-3">
          <label className="flex items-start gap-2 text-[13px] cursor-pointer">
            <input
              type="checkbox"
              checked={showJsonOverride}
              onChange={(e) => setShowJsonOverride(e.target.checked)}
              className="mt-0.5 size-3.5 accent-primary"
            />
            <span>
              <span className="font-medium text-foreground">Use this JSON instead of the form</span>
              <span className="block text-[11px] text-muted-foreground">
                When on and not empty, this JSON is sent directly to the API, overriding all form fields.
              </span>
            </span>
          </label>
          <div className="flex justify-end">
            <button
              type="button"
              onClick={() => {
                try {
                  setJsonConfig(JSON.stringify(buildConfig(), null, 2));
                } catch {
                  // ignore
                }
              }}
              className="text-xs font-medium text-primary hover:text-primary/80"
            >
              Populate from form
            </button>
          </div>
          <textarea
            value={jsonConfig}
            onChange={(e) => setJsonConfig(e.target.value)}
            aria-label="JSON configuration"
            placeholder='{"target": {"baseUrl": "...", ...}, "auth": {...}, ...}'
            rows={18}
            className={`${textareaCls} font-mono`}
          />
        </div>
      </Drawer>
    </div>
  );
}
