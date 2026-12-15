import type { CSSProperties, ReactNode } from "react";
import { Link } from "react-router";
import { Shield, Check } from "lucide-react";

export type AuthMode = "login" | "signup";
export type OpenAuth = (mode: AuthMode) => void;

export const DOCS_URL = "https://docs.cart.votal.ai";

/** Navy ground with a faint 48px grid, used by the hero and closing banner. */
export const GRID_BG: CSSProperties = {
  backgroundColor: "#0B1626",
  backgroundImage:
    "linear-gradient(rgba(255,255,255,0.045) 1px, transparent 1px), linear-gradient(90deg, rgba(255,255,255,0.045) 1px, transparent 1px)",
  backgroundSize: "48px 48px",
};

/** Scroll to an in-page section without touching the hash (the app uses HashRouter). */
export function scrollToSection(id: string) {
  document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export const primaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-[#3FB6D9] px-6 py-4 text-[17px] font-bold text-[#0B1626] transition-colors hover:bg-[#6CCBE6] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";
export const ghostButton =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-white/20 bg-white/5 px-6 py-4 text-[17px] text-white transition-colors hover:bg-white/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white";

export interface NavItem {
  label: string;
  /** In-page section id, or a route path starting with "/". */
  target: string;
}

function NavLink({ item }: { item: NavItem }) {
  const cls = "text-[15px] text-[#C9D4E0] transition-colors hover:text-white";
  if (item.target.startsWith("/")) {
    return (
      <Link to={item.target} className={cls}>
        {item.label}
      </Link>
    );
  }
  if (item.target.startsWith("http")) {
    return (
      <a href={item.target} className={cls} target="_blank" rel="noreferrer">
        {item.label}
      </a>
    );
  }
  return (
    <button type="button" onClick={() => scrollToSection(item.target)} className={cls}>
      {item.label}
    </button>
  );
}

export function PublicHeader({ nav, openAuth }: { nav: NavItem[]; openAuth: OpenAuth }) {
  return (
    <header className="mx-auto flex max-w-[1280px] flex-wrap items-center justify-between gap-4 px-6 py-5">
      <Link to="/" className="flex items-center gap-2.5 text-white">
        <span className="flex h-8 w-8 items-center justify-center rounded-[9px] bg-[#3FB6D9]">
          <Shield className="h-[18px] w-[18px] text-[#0B1626]" strokeWidth={2.4} aria-hidden="true" />
        </span>
        <span className="font-display text-[19px] font-extrabold">Red-Team AI</span>
      </Link>
      <nav aria-label="Main" className="flex flex-wrap gap-7">
        {nav.map((item) => (
          <NavLink key={item.label} item={item} />
        ))}
      </nav>
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => openAuth("login")}
          className="rounded-[10px] px-4 py-2.5 text-[15px] text-white hover:bg-white/10"
        >
          Sign in
        </button>
        <button
          type="button"
          onClick={() => openAuth("signup")}
          className="rounded-[10px] bg-[#3FB6D9] px-[18px] py-2.5 text-[15px] font-bold text-[#0B1626] hover:bg-[#6CCBE6]"
        >
          Start scanning
        </button>
      </div>
    </header>
  );
}

export function PublicFooter() {
  return (
    <footer className="border-t border-[#DCE3EA]">
      <div className="mx-auto flex max-w-[1280px] flex-wrap justify-between gap-4 px-6 py-7 text-sm text-[#4A5A6C]">
        <span>Red-Team AI · open source, MIT licensed</span>
        <span className="flex gap-5">
          <Link to="/" className="hover:text-[#0F1B2A]">
            Home
          </Link>
          <Link to="/product" className="hover:text-[#0F1B2A]">
            Product
          </Link>
          <a href={DOCS_URL} target="_blank" rel="noreferrer" className="hover:text-[#0F1B2A]">
            Docs
          </a>
        </span>
      </div>
    </footer>
  );
}

export function Eyebrow({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`text-[13px] font-bold tracking-[0.06em] text-[#0B5D78] ${className}`}>{children}</div>
  );
}

export function Tick({ children }: { children: ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <Check className="h-4 w-4 text-[#3FB6D9]" strokeWidth={2.6} aria-hidden="true" />
      {children}
    </span>
  );
}

/** Closing call-to-action banner shared by both public pages. */
export function ClosingBanner({ openAuth, title }: { openAuth: OpenAuth; title: string }) {
  return (
    <section className="mx-auto max-w-[1280px] px-6 pb-28 pt-[72px]">
      <div style={GRID_BG} className="rounded-[28px] px-6 py-[72px] text-center text-white sm:px-14">
        <h2 className="font-display text-[36px] font-extrabold leading-[1.05] tracking-[-0.02em] sm:text-[52px]">
          {title}
        </h2>
        <p className="mx-auto mt-4 max-w-[640px] text-lg text-[#C2CFDD]">
          Use your own LLM keys or the platform's. Hosted at cart.votal.ai, or on-prem with per-tenant
          encryption.
        </p>
        <div className="mt-9 flex flex-wrap justify-center gap-3">
          <button type="button" onClick={() => openAuth("signup")} className={primaryButton}>
            Create account
          </button>
          <a href={DOCS_URL} target="_blank" rel="noreferrer" className={ghostButton}>
            Read the docs
          </a>
        </div>
      </div>
    </section>
  );
}
