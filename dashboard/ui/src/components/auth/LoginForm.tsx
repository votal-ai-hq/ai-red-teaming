import { useEffect, useState, useRef, type FormEvent, type ReactNode } from "react";
import { useAuthStore } from "@/stores/authStore";
import * as authApi from "@/api/auth";
import { AlertCircle, ArrowRight, Eye, EyeOff, Lock, Mail, MailCheck, Shield, User, X } from "lucide-react";
import HCaptcha from "@hcaptcha/react-hcaptcha";
import { GRID_BG } from "@/pages/PublicSite/shared";

type Mode = "login" | "signup" | "forgot" | "sent" | "set-password";

/** Token from an emailed link: #/set-password?token=... */
function linkToken(): string | null {
  const hash = window.location.hash;
  if (!hash.startsWith("#/set-password")) return null;
  return new URLSearchParams(hash.split("?")[1] ?? "").get("token");
}

function errorMessage(err: unknown, fallback: string): string {
  const message = err instanceof Error ? err.message : fallback;
  return message.replace(/^API error \d+: /, "");
}

const HEADINGS: Record<Mode, { title: string; subtitle: string }> = {
  login: { title: "Welcome back", subtitle: "Sign in to your Red-Team AI workspace." },
  signup: { title: "Create your account", subtitle: "We'll email you a link to set your password." },
  forgot: { title: "Reset your password", subtitle: "Enter your email and we'll send you a reset link." },
  sent: { title: "Check your email", subtitle: "Your link is on its way." },
  "set-password": { title: "Choose your password", subtitle: "Use at least 8 characters." },
};

const inputClass =
  "h-12 w-full rounded-xl border border-[#D5DCE4] bg-[#F8FAFC] pl-11 pr-4 text-[15px] text-[#0F1B2A] outline-none transition-all placeholder:text-[#8FA0B4] hover:border-[#B8C4D0] focus:border-[#3FB6D9] focus:bg-white focus:ring-4 focus:ring-[#3FB6D9]/15";
const labelClass = "text-[13px] font-semibold text-[#3A4A5C]";
const linkClass = "font-semibold text-[#0B5D78] hover:text-[#08465B] hover:underline underline-offset-2";

function Field({
  id,
  label,
  icon,
  aside,
  children,
}: {
  id: string;
  label: string;
  icon: ReactNode;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between">
        <label htmlFor={id} className={labelClass}>
          {label}
        </label>
        {aside}
      </div>
      <div className="relative">
        <span className="pointer-events-none absolute left-4 top-1/2 -translate-y-1/2 text-[#8FA0B4]" aria-hidden="true">
          {icon}
        </span>
        {children}
      </div>
    </div>
  );
}

interface LoginFormProps {
  /** Which card to open on (ignored for emailed set-password links). */
  initialMode?: "login" | "signup";
  /** When given, the card opens as a dismissible dialog over the page. */
  onClose?: () => void;
}

export function LoginForm({ initialMode = "login", onClose }: LoginFormProps = {}) {
  const [token] = useState(linkToken);
  const [mode, setMode] = useState<Mode>(
    window.location.hash.startsWith("#/set-password") ? "set-password" : initialMode,
  );
  const [username, setUsername] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [captchaToken, setCaptchaToken] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const { setUser, setToken, hcaptchaSiteKey, signupEnabled } = useAuthStore();
  const captchaRef = useRef<HCaptcha>(null);

  useEffect(() => {
    if (!onClose) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const needsCaptcha = !!hcaptchaSiteKey && mode !== "set-password" && mode !== "sent";

  const switchMode = (next: Mode) => {
    if (mode === "set-password") window.location.hash = "#/dashboard";
    setMode(next);
    setError("");
    setPassword("");
    setShowPassword(false);
    captchaRef.current?.resetCaptcha();
    setCaptchaToken("");
  };

  const signIn = (user: Awaited<ReturnType<typeof authApi.login>>["user"]) => {
    setUser(user);
    setToken("session");
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError("");

    if (needsCaptcha && !captchaToken) {
      setError("Please complete the CAPTCHA verification.");
      return;
    }

    setLoading(true);
    try {
      if (mode === "login") {
        const { user } = await authApi.login(username, password, captchaToken || undefined);
        signIn(user);
      } else if (mode === "signup") {
        await authApi.signup(username, name, captchaToken || undefined);
        setMode("sent");
      } else if (mode === "forgot") {
        await authApi.forgotPassword(username, captchaToken || undefined);
        setMode("sent");
      } else if (mode === "set-password" && token) {
        const { user } = await authApi.setPassword(token, password);
        window.location.hash = "#/dashboard";
        signIn(user);
      }
    } catch (err) {
      setError(errorMessage(err, "Something went wrong"));
      // Reset captcha on failure so user can retry
      captchaRef.current?.resetCaptcha();
      setCaptchaToken("");
    } finally {
      setLoading(false);
    }
  };

  const submitLabel: Record<Exclude<Mode, "sent">, string> = {
    login: loading ? "Signing in…" : "Sign in",
    signup: loading ? "Sending…" : "Create account",
    forgot: loading ? "Sending…" : "Email me a reset link",
    "set-password": loading ? "Saving…" : "Set password and sign in",
  };

  const filled =
    mode === "login" ? !!username && !!password : mode === "set-password" ? !!token && !!password : !!username;
  const canSubmit = !loading && filled && (!needsCaptcha || !!captchaToken);
  const heading = HEADINGS[mode];

  return (
    <div
      className={`fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto p-4 ${
        onClose ? "bg-[#0B1626]/70 backdrop-blur-md" : ""
      }`}
      style={onClose ? undefined : GRID_BG}
      onMouseDown={onClose ? (e) => e.target === e.currentTarget && onClose() : undefined}
    >
      <div
        role={onClose ? "dialog" : undefined}
        aria-modal={onClose ? true : undefined}
        aria-labelledby="auth-card-title"
        className="relative my-auto w-full max-w-[420px] overflow-hidden rounded-[24px] bg-white font-sans text-[#0F1B2A] shadow-[0_32px_80px_rgba(4,12,24,0.45)] animate-in fade-in zoom-in-95 slide-in-from-bottom-2 duration-200"
      >
        <div className="h-1 bg-[#3FB6D9]" aria-hidden="true" />
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="absolute right-4 top-5 flex h-9 w-9 items-center justify-center rounded-full text-[#8FA0B4] hover:bg-[#EEF2F6] hover:text-[#0F1B2A]"
          >
            <X className="h-[18px] w-[18px]" />
          </button>
        )}

        <div className="px-8 pb-8 pt-9 sm:px-10">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-[10px] bg-[#0B1626]">
              <Shield className="h-[18px] w-[18px] text-[#3FB6D9]" strokeWidth={2.4} aria-hidden="true" />
            </span>
            <span className="font-display text-[15px] font-extrabold">Red-Team AI</span>
          </div>

          <h1
            id="auth-card-title"
            className="mt-7 font-display text-[28px] font-extrabold leading-tight tracking-[-0.02em]"
          >
            {heading.title}
          </h1>
          <p className="mt-1.5 text-[15px] text-[#4A5A6C]">{heading.subtitle}</p>
          {new URLSearchParams(window.location.search).has("aws") && (mode === "login" || mode === "signup") && (
            <p className="mt-3 rounded-lg border border-[#C9D6E4] bg-[#F3F6F9] px-3 py-2 text-[13px] text-[#4A5A6C]">
              You came from AWS Marketplace. Your subscription will be linked to the account you create or sign in
              to here.
            </p>
          )}

          {mode === "sent" ? (
            <div className="mt-7 flex flex-col gap-5">
              <div className="flex gap-4 rounded-2xl bg-[#E3F4F9] p-4">
                <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-white text-[#0B5D78]">
                  <MailCheck className="h-5 w-5" aria-hidden="true" />
                </span>
                <p className="text-sm leading-relaxed text-[#0F1B2A]">
                  If <span className="font-semibold">{username}</span> can be used here, we've emailed it a link to
                  choose your password. The link expires in 24 hours.
                </p>
              </div>
              <button type="button" onClick={() => switchMode("login")} className={`self-start text-sm ${linkClass}`}>
                ← Back to sign in
              </button>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="mt-7 flex flex-col gap-4">
              {mode === "set-password" && !token && (
                <div className="flex gap-2.5 rounded-xl bg-[#FDECEA] px-3.5 py-3 text-sm text-[#7A2A22]" role="alert">
                  <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
                  This link is incomplete. Request a new one.
                </div>
              )}

              {mode !== "set-password" && (
                <Field
                  id="auth-username"
                  label={mode === "login" ? (signupEnabled ? "Email or username" : "Username") : "Work email"}
                  icon={
                    mode === "login" && !signupEnabled ? (
                      <User className="h-[18px] w-[18px]" />
                    ) : (
                      <Mail className="h-[18px] w-[18px]" />
                    )
                  }
                >
                  <input
                    id="auth-username"
                    type={mode === "login" ? "text" : "email"}
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    autoComplete={mode === "login" ? "username" : "email"}
                    autoFocus={!!onClose}
                    placeholder={mode === "login" && !signupEnabled ? "Your username" : "you@company.com"}
                    className={inputClass}
                  />
                </Field>
              )}

              {mode === "signup" && (
                <Field id="auth-name" label="Name (optional)" icon={<User className="h-[18px] w-[18px]" />}>
                  <input
                    id="auth-name"
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    autoComplete="name"
                    placeholder="Your name"
                    className={inputClass}
                  />
                </Field>
              )}

              {(mode === "login" || mode === "set-password") && (
                <Field
                  id="auth-password"
                  label={mode === "set-password" ? "New password" : "Password"}
                  icon={<Lock className="h-[18px] w-[18px]" />}
                  aside={
                    mode === "login" && signupEnabled ? (
                      <button type="button" onClick={() => switchMode("forgot")} className={`text-[13px] ${linkClass}`}>
                        Forgot password?
                      </button>
                    ) : undefined
                  }
                >
                  <input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    autoComplete={mode === "set-password" ? "new-password" : "current-password"}
                    autoFocus={mode === "set-password"}
                    placeholder={mode === "set-password" ? "At least 8 characters" : "Your password"}
                    className={`${inputClass} pr-12`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    aria-pressed={showPassword}
                    className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-[#8FA0B4] hover:bg-[#EEF2F6] hover:text-[#3A4A5C]"
                  >
                    {showPassword ? <EyeOff className="h-[18px] w-[18px]" /> : <Eye className="h-[18px] w-[18px]" />}
                  </button>
                </Field>
              )}

              {needsCaptcha && (
                <div className="flex justify-center pt-1">
                  <HCaptcha
                    ref={captchaRef}
                    sitekey={hcaptchaSiteKey}
                    onVerify={(token) => setCaptchaToken(token)}
                    onExpire={() => setCaptchaToken("")}
                    onError={() => setCaptchaToken("")}
                  />
                </div>
              )}

              {error && (
                <div className="flex gap-2.5 rounded-xl bg-[#FDECEA] px-3.5 py-3 text-sm text-[#7A2A22]" role="alert">
                  <AlertCircle className="mt-0.5 h-4 w-4 flex-none" aria-hidden="true" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={!canSubmit}
                className="group mt-1 flex h-12 w-full items-center justify-center gap-2 rounded-xl bg-[#0B1626] text-[15px] font-semibold text-white transition-all hover:bg-[#16253A] focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[#3FB6D9]/30 disabled:cursor-not-allowed disabled:bg-[#0B1626]/35"
              >
                {loading && (
                  <span
                    className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"
                    aria-hidden="true"
                  />
                )}
                {submitLabel[mode]}
                {!loading && (
                  <ArrowRight
                    className="h-4 w-4 transition-transform group-enabled:group-hover:translate-x-0.5"
                    aria-hidden="true"
                  />
                )}
              </button>
              {needsCaptcha && !captchaToken && filled && (
                <p className="-mt-1 text-center text-xs text-[#4A5A6C]">Complete the check above to continue.</p>
              )}

              {mode === "login" && signupEnabled && (
                <p className="mt-1 text-center text-sm text-[#4A5A6C]">
                  New to Red-Team AI?{" "}
                  <button type="button" onClick={() => switchMode("signup")} className={linkClass}>
                    Create an account
                  </button>
                </p>
              )}
              {mode !== "login" && (
                <p className="mt-1 text-center text-sm text-[#4A5A6C]">
                  {mode === "signup" ? "Already have an account? " : ""}
                  <button type="button" onClick={() => switchMode("login")} className={linkClass}>
                    {mode === "signup" ? "Sign in" : "← Back to sign in"}
                  </button>
                </p>
              )}
            </form>
          )}
        </div>

        {mode === "login" && (
          <div className="flex items-center justify-center gap-2 border-t border-[#EEF2F6] bg-[#F8FAFC] px-6 py-3.5 text-xs text-[#4A5A6C]">
            <Lock className="h-3.5 w-3.5" aria-hidden="true" />
            Your session is kept in a secure cookie, shared across tabs.
          </div>
        )}
      </div>
    </div>
  );
}
