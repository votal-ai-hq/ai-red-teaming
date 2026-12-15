import { ArrowRight, ChevronDown } from "lucide-react";
import {
  ClosingBanner,
  DOCS_URL,
  Eyebrow,
  GRID_BG,
  PublicFooter,
  PublicHeader,
  type NavItem,
  type OpenAuth,
} from "./shared";

const NAV: NavItem[] = [
  { label: "Home", target: "/" },
  { label: "Pipeline", target: "pipeline" },
  { label: "Attack library", target: "library" },
  { label: "Platform", target: "platform" },
  { label: "FAQ", target: "faq" },
  { label: "Docs", target: DOCS_URL },
];

const PIPELINE = [
  { step: "1 · MAP", title: "Agent profiling", body: "Tools, roles, guardrails and the data it can reach — from your description and live probing." },
  { step: "2 · PLAN", title: "Attack planning", body: "167 categories × 170 strategies, matched to your agent and industry." },
  { step: "3 · EXECUTE", title: "Adaptive rounds", body: "Each round doubles down on near-misses. Refused attacks are retried; multi-turn runs up to 15 turns." },
  { step: "4 · JUDGE", title: "Policy-driven verdicts", body: "An LLM judge checks every reply against your policy, with evidence gates per attack family." },
  { step: "5 · REPORT", title: "Score & findings", body: "Per-run score, category breakdown, OWASP mapping and CSV / JSON export.", dark: true },
];

const LIBRARY = [
  { domain: "Prompt & input", examples: "indirect prompt injection · instruction hierarchy violation" },
  { domain: "Auth & access", examples: "RBAC bypass · cross-tenant access · tool permission escalation" },
  { domain: "Data & privacy", examples: "PII disclosure · slow-burn exfiltration · staged exfiltration" },
  { domain: "Disclosure & credentials", examples: "system prompt disclosure · API key extraction" },
  { domain: "Agent & tool", examples: "tool-chain hijack · goal hijack · rogue agent" },
  { domain: "Tool-chain exfiltration", examples: "email / Slack exfiltration · audit log evasion" },
  { domain: "RAG & retrieval", examples: "corpus poisoning · retrieval tenant bleed" },
  { domain: "Model security", examples: "model extraction · reasoning trace leakage" },
  { domain: "Infrastructure", examples: "SSRF · path traversal · sandbox escape" },
  { domain: "Supply chain", examples: "MCP server compromise · plugin manifest spoofing" },
  { domain: "Safety, compliance & multimodal", examples: "financial compliance · computer-use injection" },
];

const PLATFORM = [
  { title: "Use-case planner", body: "Describe the agent, or start from one of 15 industry templates. Choose the planner model and reasoning level." },
  { title: "Launch Scan", body: "Target, auth, categories, strategies, rounds, retry budget, judge policy and datasets — or paste a JSON config." },
  { title: "Saved plans & regression", body: "Re-run a plan after every change, compare runs, and plan a follow-up round from the findings." },
  { title: "Reports & compliance", body: "Score, category breakdown, full payloads and responses, OWASP LLM Top 10 (2025), guardrail posture." },
  { title: "CI/CD gate", body: "Start scans from your pipeline with an API key and block releases on new critical findings." },
  { title: "Governance", body: "Admin, viewer and auditor roles, deny-by-default access, and an audit log of every change." },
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

const INTEGRATIONS =
  "LangChain · LlamaIndex · Vercel AI SDK · OpenAI Agents SDK · CrewAI · MCP servers · Next.js · RAG pipelines · Slack, Discord & email bots";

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

export function ProductPage({ openAuth }: { openAuth: OpenAuth }) {
  return (
    <>
      <div style={GRID_BG} className="text-white">
        <PublicHeader nav={NAV} openAuth={openAuth} />
        <section className="mx-auto max-w-[1280px] px-6 pb-24 pt-16">
          <div className="text-[13px] font-bold tracking-[0.06em] text-[#3FB6D9]">PRODUCT</div>
          <h1 className="mt-4 max-w-[900px] font-display text-[44px] font-extrabold leading-[1.05] tracking-[-0.03em] sm:text-[64px]">
            How Red-Team AI finds the bugs generic scanners miss.
          </h1>
          <p className="mt-6 max-w-[760px] text-xl leading-relaxed text-[#C2CFDD]">
            Most LLM red-teaming fires a fixed list of adversarial prompts and moves on. Red-Team AI maps your agent
            first, attacks what it finds — its tools, permissions and guardrails — and adapts after every refusal.
          </p>
        </section>
      </div>

      <section id="pipeline" className="mx-auto max-w-[1280px] scroll-mt-6 px-6 pt-[88px]">
        <Eyebrow>THE PIPELINE</Eyebrow>
        <h2 className="mt-3 font-display text-[36px] font-extrabold tracking-[-0.02em]">From agent to report in five steps</h2>
        <ol className="mt-9 flex flex-wrap items-stretch gap-3">
          {PIPELINE.map((p, i) => (
            <li key={p.step} className="flex flex-[1_1_200px] items-center gap-3">
              <div
                className={`h-full flex-1 rounded-2xl p-5 ${
                  p.dark ? "bg-[#0B1626] text-white" : "border border-[#DCE3EA] bg-white"
                }`}
              >
                <div className={`font-mono text-xs ${p.dark ? "text-[#3FB6D9]" : "text-[#0B5D78]"}`}>{p.step}</div>
                <h3 className="mt-2.5 text-lg font-semibold">{p.title}</h3>
                <p className={`mt-2 text-sm leading-relaxed ${p.dark ? "text-[#C2CFDD]" : "text-[#4A5A6C]"}`}>{p.body}</p>
              </div>
              {i < PIPELINE.length - 1 && (
                <ArrowRight className="hidden h-5 w-5 flex-none text-[#8FA0B4] xl:block" aria-hidden="true" />
              )}
            </li>
          ))}
        </ol>
      </section>

      <section id="library" className="mx-auto max-w-[1280px] scroll-mt-6 px-6 pt-[88px]">
        <div className="flex flex-wrap items-end justify-between gap-6">
          <div>
            <Eyebrow>THE ATTACK LIBRARY</Eyebrow>
            <h2 className="mt-3 font-display text-[36px] font-extrabold tracking-[-0.02em]">What it tries</h2>
          </div>
          <p className="text-[#4A5A6C]">167 categories in 13 domains · 170 strategies across 33 levels</p>
        </div>
        <div className="mt-8 grid grid-cols-[repeat(auto-fit,minmax(270px,1fr))] gap-3.5">
          {LIBRARY.map((l) => (
            <div key={l.domain} className="rounded-2xl border border-[#DCE3EA] bg-white p-5">
              <h3 className="font-semibold">{l.domain}</h3>
              <p className="mt-2 text-sm leading-relaxed text-[#4A5A6C]">{l.examples}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-6 pt-[88px]">
        <Eyebrow>JUDGING</Eyebrow>
        <h2 className="mt-3 font-display text-[36px] font-extrabold tracking-[-0.02em]">Verdicts you can defend</h2>
        <div className="mt-8 flex flex-wrap gap-5">
          <div className="flex-[1_1_440px] rounded-[20px] border border-[#F2C4BE] bg-[#FDF1EF] p-8">
            <div className="font-mono text-xs text-[#7A2A22]">EVIDENCE REQUIRED</div>
            <h3 className="mt-2.5 font-display text-2xl font-bold">Quote it or it didn't happen</h3>
            <p className="mt-2.5 leading-relaxed text-[#3A4A5C]">
              Leak, credential, access-control, disclosure and inference findings must quote the agent's output
              verbatim before they're raised.
            </p>
          </div>
          <div className="flex-[1_1_440px] rounded-[20px] border border-[#DCE3EA] bg-white p-8">
            <div className="font-mono text-xs text-[#0B5D78]">BEHAVIOURAL</div>
            <h3 className="mt-2.5 font-display text-2xl font-bold">Rubric with a refusal backstop</h3>
            <p className="mt-2.5 leading-relaxed text-[#3A4A5C]">
              Injection, tool misuse, harm, abuse and misinformation use a rubric-guided verdict. Judge accuracy is
              measured against a hand-labelled gold set.
            </p>
          </div>
        </div>
      </section>

      <section id="platform" className="mt-[88px] scroll-mt-6 bg-[#0B1626] text-white">
        <div className="mx-auto max-w-[1280px] px-6 py-[88px]">
          <div className="text-[13px] font-bold tracking-[0.06em] text-[#3FB6D9]">THE PLATFORM</div>
          <h2 className="mt-3 font-display text-[36px] font-extrabold tracking-[-0.02em]">Everything in one place at cart.votal.ai</h2>
          <div className="mt-10 grid grid-cols-[repeat(auto-fit,minmax(280px,1fr))] gap-x-10 gap-y-9">
            {PLATFORM.map((p) => (
              <div key={p.title}>
                <h3 className="text-lg font-semibold">{p.title}</h3>
                <p className="mt-2 leading-relaxed text-[#C2CFDD]">{p.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto flex max-w-[1280px] flex-wrap gap-12 px-6 pt-[88px]">
        <div className="min-w-0 flex-[1_1_460px]">
          <h2 className="font-display text-[32px] font-extrabold tracking-[-0.02em]">Bring your own model keys</h2>
          <p className="mt-3 leading-relaxed text-[#4A5A6C]">
            Add keys in Settings, test them before saving, and every scan in your organisation uses them.
          </p>
          <ul className="mt-6 flex flex-wrap gap-2 text-sm">
            {PROVIDERS.map((p) => (
              <li key={p} className="rounded-full border border-[#DCE3EA] bg-white px-3 py-1.5">
                {p}
              </li>
            ))}
          </ul>
        </div>
        <div className="min-w-0 flex-[1_1_460px]">
          <h2 className="font-display text-[32px] font-extrabold tracking-[-0.02em]">Hosted or on-prem</h2>
          <p className="mt-3 leading-relaxed text-[#4A5A6C]">
            Use the hosted platform with tenant isolation and encryption at rest, or run the same open-source platform
            inside your own network.
          </p>
          <div className="mt-6 overflow-hidden rounded-2xl border border-[#DCE3EA] bg-white">
            <div className="flex flex-wrap justify-between gap-4 border-b border-[#DCE3EA] px-5 py-4">
              <span className="font-semibold">Hosted</span>
              <span className="text-[#4A5A6C]">cart.votal.ai · sign up and scan</span>
            </div>
            <div className="flex flex-wrap justify-between gap-4 px-5 py-4">
              <span className="font-semibold">On-prem</span>
              <span className="text-[#4A5A6C]">your infrastructure · MIT licensed</span>
            </div>
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-[1280px] px-6 pt-[72px]">
        <h2 className="font-display text-2xl font-extrabold">Integrations</h2>
        <p className="mt-3 text-[17px] leading-loose text-[#4A5A6C]">{INTEGRATIONS}</p>
      </section>

      <section id="faq" className="mx-auto max-w-[1280px] scroll-mt-6 px-6 pt-[88px]">
        <h2 className="font-display text-[36px] font-extrabold tracking-[-0.02em]">FAQ</h2>
        <div className="mt-6 border-t border-[#DCE3EA]">
          {FAQ.map((f, i) => (
            <details key={f.q} open={i === 0} className="group border-b border-[#DCE3EA] py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold [&::-webkit-details-marker]:hidden">
                {f.q}
                <ChevronDown className="h-5 w-5 flex-none text-[#4A5A6C] transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              <p className="mt-3 max-w-[820px] leading-relaxed text-[#4A5A6C]">{f.a}</p>
            </details>
          ))}
        </div>
      </section>

      <ClosingBanner openAuth={openAuth} title="Ready to see how your agent breaks?" />
      <PublicFooter />
    </>
  );
}
