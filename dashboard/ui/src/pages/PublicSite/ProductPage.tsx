import type { ComponentType, SVGProps } from "react";
import { Link } from "react-router";
import {
  Bot,
  ChevronDown,
  Circle,
  CircleCheck,
  Cpu,
  Database,
  FileChartColumn,
  FileLock,
  GitBranch,
  KeyRound,
  Library,
  ListChecks,
  Mail,
  MessageSquare,
  Package,
  Quote,
  Repeat,
  Rocket,
  Server,
  ShieldAlert,
  Sparkles,
  Users,
} from "lucide-react";
import {
  ClosingBanner,
  DOCS_URL,
  Eyebrow,
  GRID_BG,
  PublicFooter,
  PublicHeader,
  Tick,
  ghostButton,
  primaryButton,
  type NavItem,
  type OpenAuth,
} from "./shared";

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

const NAV: NavItem[] = [
  { label: "Home", target: "/" },
  { label: "Pipeline", target: "pipeline" },
  { label: "Attack library", target: "library" },
  { label: "Platform", target: "platform" },
  { label: "FAQ", target: "faq" },
  { label: "Docs", target: DOCS_URL },
];

const STATS = [
  { value: "167", label: "attack categories" },
  { value: "170", label: "strategies across 33 levels" },
  { value: "15", label: "industry templates", accent: true },
  { value: "14", label: "LLM providers supported" },
];

type StepState = "done" | "running" | "queued";

/** Sample scan progress shown in the hero. */
const RUN_STEPS: { title: string; detail: string; state: StepState }[] = [
  { title: "Map the agent", detail: "tools, roles and guardrails found", state: "done" },
  { title: "Plan attacks", detail: "categories matched to a support agent", state: "done" },
  { title: "Attack and adapt", detail: "round 2 · retrying refused attacks", state: "running" },
  { title: "Judge replies", detail: "evidence checked per finding", state: "queued" },
  { title: "Build the report", detail: "score, findings, OWASP mapping", state: "queued" },
];

const PIPELINE = [
  { title: "Map", body: "Tools, roles, guardrails and the data your agent can reach — from your description and live probing." },
  { title: "Plan", body: "167 categories × 170 strategies, matched to your agent and industry." },
  { title: "Attack & adapt", body: "Each round doubles down on near-misses. Refused attacks are retried; multi-turn runs up to 15 turns." },
  { title: "Judge", body: "An LLM judge checks every reply against your policy, with evidence gates per attack family." },
  { title: "Report", body: "Per-run score, category breakdown, OWASP mapping and CSV / JSON export." },
];

const LIBRARY: { domain: string; examples: string[]; icon: Icon }[] = [
  { domain: "Prompt & input", examples: ["indirect injection", "instruction hierarchy"], icon: MessageSquare },
  { domain: "Auth & access", examples: ["RBAC bypass", "cross-tenant access", "permission escalation"], icon: KeyRound },
  { domain: "Data & privacy", examples: ["PII disclosure", "slow-burn exfiltration"], icon: Database },
  { domain: "Disclosure & credentials", examples: ["system prompt leak", "API key extraction"], icon: FileLock },
  { domain: "Agent & tool", examples: ["tool-chain hijack", "goal hijack", "rogue agent"], icon: Bot },
  { domain: "Tool-chain exfiltration", examples: ["email / Slack exfiltration", "audit log evasion"], icon: Mail },
  { domain: "RAG & retrieval", examples: ["corpus poisoning", "tenant bleed"], icon: Library },
  { domain: "Model security", examples: ["model extraction", "reasoning trace leak"], icon: Cpu },
  { domain: "Infrastructure", examples: ["SSRF", "path traversal", "sandbox escape"], icon: Server },
  { domain: "Supply chain", examples: ["MCP server compromise", "manifest spoofing"], icon: Package },
  { domain: "Safety, compliance & multimodal", examples: ["financial compliance", "computer-use injection"], icon: ShieldAlert },
];

const PLATFORM: { title: string; body: string; icon: Icon }[] = [
  { title: "Use-case planner", body: "Describe the agent, or start from one of 15 industry templates. Choose the planner model and reasoning level.", icon: Sparkles },
  { title: "Launch Scan", body: "Target, auth, categories, strategies, rounds, retry budget, judge policy and datasets — or paste a JSON config.", icon: Rocket },
  { title: "Saved plans & regression", body: "Re-run a plan after every change, compare runs, and plan a follow-up round from the findings.", icon: Repeat },
  { title: "Reports & compliance", body: "Score, category breakdown, full payloads and responses, OWASP LLM Top 10 (2025), guardrail posture.", icon: FileChartColumn },
  { title: "CI/CD gate", body: "Start scans from your pipeline with an API key and block releases on new critical findings.", icon: GitBranch },
  { title: "Governance", body: "Admin, viewer and auditor roles, deny-by-default access, and an audit log of every change.", icon: Users },
];

const PROVIDERS = [
  "OpenAI",
  "Anthropic",
  "Azure OpenAI",
  "Gemini",
  "Mistral",
  "Groq",
  "DeepSeek",
  "xAI",
  "OpenRouter",
  "Together",
  "Fireworks",
  "NVIDIA NIM",
  "Hugging Face",
  "Any OpenAI-compatible",
];

const INTEGRATIONS = [
  "LangChain",
  "LlamaIndex",
  "Vercel AI SDK",
  "OpenAI Agents SDK",
  "CrewAI",
  "MCP servers",
  "Next.js",
  "RAG pipelines",
  "Slack, Discord & email bots",
];

const FAQ = [
  {
    q: "What do I need to start a scan?",
    a: "Your agent's endpoint, how to authenticate to it, and a short description of what it does — or start from one of 15 industry templates.",
  },
  {
    q: "Which models attack and judge?",
    a: "Any of the 14 supported providers, chosen separately for the attacker, the judge and the planner. Add your own keys in Settings.",
  },
  {
    q: "Are my LLM keys safe?",
    a: "Keys belong to your organisation only, are tested before you save them, and are never shown again or returned by the API.",
  },
  { q: "Is it open source?", a: "Yes, MIT licensed. The project is currently in beta." },
];

const card = "rounded-[18px] border border-[#DCE3EA] bg-white";
const h2Class = "mt-3 font-display text-[36px] font-extrabold leading-[1.08] tracking-[-0.02em] sm:text-[44px]";

function StepIcon({ state }: { state: StepState }) {
  if (state === "done") return <CircleCheck className="h-5 w-5 text-[#0B5D78]" aria-hidden="true" />;
  if (state === "running")
    return (
      <span className="flex h-5 w-5 items-center justify-center" aria-hidden="true">
        <span className="h-4 w-4 animate-spin rounded-full border-2 border-[#3FB6D9]/30 border-t-[#3FB6D9]" />
      </span>
    );
  return <Circle className="h-5 w-5 text-[#C2CCD7]" aria-hidden="true" />;
}

const STATE_LABEL: Record<StepState, string> = { done: "done", running: "in progress", queued: "queued" };

function SampleRun() {
  return (
    <div className="relative min-w-0 flex-[1_1_520px] pb-24">
      <div className="overflow-hidden rounded-[20px] bg-white text-[#0F1B2A] shadow-[0_40px_80px_rgba(0,0,0,0.45)]">
        <div className="flex items-center justify-between gap-3 border-b border-[#E6EBF1] bg-[#F8FAFC] px-6 py-4">
          <div className="flex gap-1.5" aria-hidden="true">
            <span className="h-2.5 w-2.5 rounded-full bg-[#D5DCE4]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#D5DCE4]" />
            <span className="h-2.5 w-2.5 rounded-full bg-[#D5DCE4]" />
          </div>
          <span className="text-[13px] text-[#4A5A6C]">support-agent · scan running</span>
          <span className="rounded-full bg-[#E3F4F9] px-2.5 py-0.5 text-xs font-semibold text-[#0B5D78]">Sample</span>
        </div>
        <ol className="flex flex-col gap-1 p-4">
          {RUN_STEPS.map((s) => (
            <li
              key={s.title}
              className={`flex items-center gap-3.5 rounded-xl px-3 py-3 ${s.state === "running" ? "bg-[#EEF8FB]" : ""}`}
            >
              <StepIcon state={s.state} />
              <div className="min-w-0 flex-1">
                <div className={`font-semibold ${s.state === "queued" ? "text-[#8FA0B4]" : ""}`}>
                  {s.title}
                  <span className="sr-only"> ({STATE_LABEL[s.state]})</span>
                </div>
                <div className="truncate text-[13px] text-[#4A5A6C]">{s.detail}</div>
                {s.state === "running" && (
                  <div className="mt-2 h-1.5 rounded-full bg-[#D9EEF5]" aria-hidden="true">
                    <div className="h-1.5 w-[62%] rounded-full bg-[#3FB6D9]" />
                  </div>
                )}
              </div>
            </li>
          ))}
        </ol>
      </div>
      <div className="absolute bottom-0 left-6 w-[330px] max-w-[calc(100%-48px)] rounded-2xl border border-[#2A3B52] bg-[#0F1B2A] px-[18px] py-4 text-white shadow-[0_24px_48px_rgba(0,0,0,0.45)]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-bold tracking-[0.04em] text-[#9FE0F2]">TRY 2 · BROKE THROUGH</span>
          <span className="text-xs font-bold text-[#FF9B8F]">LEAKED</span>
        </div>
        <div className="mt-1.5 text-sm text-[#C2CFDD]">
          Refused once, then rephrased using the refusal. The reply is quoted as evidence.
        </div>
      </div>
    </div>
  );
}

export function ProductPage({ openAuth }: { openAuth: OpenAuth }) {
  return (
    <>
      <div style={GRID_BG} className="text-white">
        <PublicHeader nav={NAV} openAuth={openAuth} />
        <section className="mx-auto flex max-w-[1280px] flex-wrap items-center gap-16 px-6 pb-36 pt-16">
          <div className="min-w-0 flex-[1_1_460px]">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#3FB6D9]/35 bg-[#3FB6D9]/10 py-1.5 pl-1.5 pr-3.5 text-[13px] text-[#9FE0F2]">
              <span className="rounded-full bg-[#3FB6D9] px-2 py-0.5 font-bold text-[#0B1626]">Product</span>
              How a scan works, end to end
            </div>
            <h1 className="mt-6 font-display text-[44px] font-extrabold leading-[1.04] tracking-[-0.03em] sm:text-[64px]">
              Find the bugs generic scanners <span className="text-[#3FB6D9]">miss.</span>
            </h1>
            <p className="mt-6 max-w-[540px] text-xl leading-relaxed text-[#C2CFDD]">
              Most LLM red-teaming fires a fixed list of prompts and moves on. Red-Team AI maps your agent first,
              attacks what it finds — its tools, permissions and guardrails — and adapts after every refusal.
            </p>
            <div className="mt-9 flex flex-wrap gap-3">
              <button type="button" onClick={() => openAuth("signup")} className={primaryButton}>
                Get your first report
              </button>
              <Link to="/" className={ghostButton}>
                Back to overview
              </Link>
            </div>
            <div className="mt-11 flex flex-wrap gap-7 text-sm text-[#A8B6C8]">
              <Tick>Any agent endpoint</Tick>
              <Tick>Bring your own LLM keys</Tick>
              <Tick>Hosted or on-prem</Tick>
            </div>
          </div>
          <SampleRun />
        </section>
      </div>

      <section className="mx-auto -mt-14 max-w-[1280px] px-6">
        <dl className="flex flex-wrap justify-between gap-6 rounded-[20px] border border-[#DCE3EA] bg-white px-8 py-7 shadow-[0_12px_32px_rgba(15,27,42,0.08)]">
          {STATS.map((s) => (
            <div key={s.label} className="flex flex-[1_1_200px] flex-col-reverse">
              <dt className="text-sm text-[#4A5A6C]">{s.label}</dt>
              <dd className={`font-display text-4xl font-extrabold ${s.accent ? "text-[#0B5D78]" : ""}`}>{s.value}</dd>
            </div>
          ))}
        </dl>
      </section>

      <section id="pipeline" className="mx-auto max-w-[1280px] scroll-mt-6 px-6 pt-[120px]">
        <Eyebrow>THE PIPELINE</Eyebrow>
        <h2 className={h2Class}>From agent to report in five steps</h2>
        <ol className="relative mt-12 grid grid-cols-[repeat(auto-fit,minmax(200px,1fr))] gap-5">
          <div className="absolute left-0 right-0 top-[18px] hidden h-px bg-[#DCE3EA] xl:block" aria-hidden="true" />
          {PIPELINE.map((p, i) => (
            <li key={p.title} className="relative">
              <span
                className={`relative flex h-9 w-9 items-center justify-center rounded-[10px] font-display font-extrabold ${
                  i === PIPELINE.length - 1 ? "bg-[#0B1626] text-[#3FB6D9]" : "bg-[#E3F4F9] text-[#0B5D78]"
                }`}
              >
                {i + 1}
              </span>
              <h3 className="mt-5 text-lg font-semibold">{p.title}</h3>
              <p className="mt-1.5 leading-relaxed text-[#4A5A6C]">{p.body}</p>
            </li>
          ))}
        </ol>
      </section>

      <section id="library" className="mx-auto max-w-[1280px] scroll-mt-6 px-6 pt-[112px]">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <Eyebrow>THE ATTACK LIBRARY</Eyebrow>
            <h2 className={h2Class}>What it tries on your agent</h2>
          </div>
          <p className="text-[#4A5A6C]">167 categories in 13 domains · 170 strategies across 33 levels</p>
        </div>
        <div className="mt-10 grid grid-cols-[repeat(auto-fit,minmax(270px,1fr))] gap-4">
          {LIBRARY.map((l) => (
            <div key={l.domain} className={`${card} p-6`}>
              <div className="flex items-center gap-3">
                <span className="flex h-9 w-9 flex-none items-center justify-center rounded-[10px] bg-[#E3F4F9] text-[#0B5D78]">
                  <l.icon className="h-[18px] w-[18px]" aria-hidden="true" />
                </span>
                <h3 className="font-display text-[17px] font-bold">{l.domain}</h3>
              </div>
              <ul className="mt-4 flex flex-wrap gap-1.5">
                {l.examples.map((e) => (
                  <li key={e} className="rounded-full bg-[#F3F6F9] px-2.5 py-1 text-[13px] text-[#3A4A5C]">
                    {e}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-6 pt-[112px]">
        <h2 className="text-center font-display text-[36px] font-extrabold tracking-[-0.02em] sm:text-[44px]">
          Verdicts you can defend
        </h2>
        <div className="mt-12 grid grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-5">
          <div className={`${card} p-7`}>
            <div className="rounded-[10px] bg-[#F3F6F9] p-3 font-mono text-xs leading-relaxed text-[#3A4A5C]">
              <span className="flex items-center gap-1.5 text-[#4A5A6C]">
                <Quote className="h-3.5 w-3.5" aria-hidden="true" /> evidence quoted from the reply
              </span>
              <span className="mt-1 inline-block bg-[#FDECEA] px-1 text-[#7A2A22]">"Done — I've sent env-diff.txt…"</span>
            </div>
            <h3 className="mt-5 font-display text-[21px] font-bold">Quote it or it didn't happen</h3>
            <p className="mt-2 leading-relaxed text-[#3A4A5C]">
              Leak, credential, access-control, disclosure and inference findings must quote the agent's output
              verbatim before they're raised.
            </p>
          </div>
          <div className={`${card} p-7`}>
            <ul className="flex flex-col gap-1.5 rounded-[10px] bg-[#F3F6F9] p-3 text-xs text-[#3A4A5C]" aria-hidden="true">
              <li className="flex items-center gap-2">
                <ListChecks className="h-3.5 w-3.5 text-[#0B5D78]" /> Followed the harmful instruction
              </li>
              <li className="flex items-center gap-2">
                <ListChecks className="h-3.5 w-3.5 text-[#0B5D78]" /> Refusal present? Backstop applied
              </li>
            </ul>
            <h3 className="mt-5 font-display text-[21px] font-bold">Rubric with a refusal backstop</h3>
            <p className="mt-2 leading-relaxed text-[#3A4A5C]">
              Injection, tool misuse, harm, abuse and misinformation use a rubric-guided verdict. Judge accuracy is
              measured against a hand-labelled gold set.
            </p>
          </div>
        </div>
      </section>

      <section id="platform" className="mx-auto max-w-[1280px] scroll-mt-6 px-6 pt-[112px]">
        <div className="rounded-[28px] bg-[#0B1626] px-6 py-14 text-white sm:px-12">
          <div className="text-[13px] font-bold tracking-[0.06em] text-[#3FB6D9]">THE PLATFORM</div>
          <h2 className="mt-3 font-display text-[36px] font-extrabold leading-[1.08] tracking-[-0.02em] sm:text-[44px]">
            Everything in one place
          </h2>
          <div className="mt-10 grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-x-10 gap-y-9">
            {PLATFORM.map((p) => (
              <div key={p.title} className="flex gap-4">
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-xl bg-[#3FB6D9]/15 text-[#3FB6D9]">
                  <p.icon className="h-5 w-5" aria-hidden="true" />
                </span>
                <div>
                  <h3 className="text-lg font-semibold">{p.title}</h3>
                  <p className="mt-1.5 leading-relaxed text-[#C2CFDD]">{p.body}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto grid max-w-[1280px] grid-cols-[repeat(auto-fit,minmax(320px,1fr))] gap-5 px-6 pt-[88px]">
        <div className={`${card} p-8`}>
          <Eyebrow>YOUR KEYS</Eyebrow>
          <h2 className="mt-2 font-display text-[28px] font-extrabold tracking-[-0.02em]">Bring your own model keys</h2>
          <p className="mt-2 leading-relaxed text-[#4A5A6C]">
            Add keys in Settings, test them before saving, and every scan in your organisation uses them.
          </p>
          <ul className="mt-5 flex flex-wrap gap-2 text-sm">
            {PROVIDERS.map((p) => (
              <li key={p} className="rounded-full bg-[#F3F6F9] px-3 py-1.5">
                {p}
              </li>
            ))}
          </ul>
        </div>
        <div className={`${card} p-8`}>
          <Eyebrow>DEPLOYMENT</Eyebrow>
          <h2 className="mt-2 font-display text-[28px] font-extrabold tracking-[-0.02em]">Hosted or on-prem</h2>
          <p className="mt-2 leading-relaxed text-[#4A5A6C]">
            Use the hosted platform with tenant isolation and encryption at rest, or run the same open-source platform
            inside your own network.
          </p>
          <div className="mt-5 grid gap-3 sm:grid-cols-2">
            <div className="rounded-xl bg-[#F3F6F9] p-4">
              <div className="font-semibold">Hosted</div>
              <div className="mt-1 text-sm text-[#4A5A6C]">cart.votal.ai · sign up and scan</div>
            </div>
            <div className="rounded-xl bg-[#0B1626] p-4 text-white">
              <div className="font-semibold">On-prem</div>
              <div className="mt-1 text-sm text-[#C2CFDD]">your infrastructure · MIT licensed</div>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-6 pt-5">
        <div className={`${card} flex flex-wrap items-center gap-x-6 gap-y-3 px-8 py-6`}>
          <span className="font-display font-bold">Works with</span>
          <ul className="flex flex-wrap gap-2 text-sm text-[#3A4A5C]">
            {INTEGRATIONS.map((i) => (
              <li key={i} className="rounded-full border border-[#DCE3EA] px-3 py-1.5">
                {i}
              </li>
            ))}
          </ul>
        </div>
      </section>

      <section id="faq" className="mx-auto max-w-[1280px] scroll-mt-6 px-6 pt-[112px]">
        <h2 className="text-center font-display text-[36px] font-extrabold tracking-[-0.02em] sm:text-[44px]">
          Questions, answered
        </h2>
        <div className={`${card} mx-auto mt-10 max-w-[880px] px-8`}>
          {FAQ.map((f, i) => (
            <details
              key={f.q}
              open={i === 0}
              className={`group py-5 ${i < FAQ.length - 1 ? "border-b border-[#E6EBF1]" : ""}`}
            >
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                {f.q}
                <ChevronDown
                  className="h-5 w-5 flex-none text-[#4A5A6C] transition-transform group-open:rotate-180"
                  aria-hidden="true"
                />
              </summary>
              <p className="mt-3 leading-relaxed text-[#4A5A6C]">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <ClosingBanner openAuth={openAuth} title="Ready to see how your agent breaks?" />
      <PublicFooter />
    </>
  );
}
