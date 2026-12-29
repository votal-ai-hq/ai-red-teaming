import { useEffect, useState } from "react";
import { useLocation } from "react-router";
import { useAuthStore } from "@/stores/authStore";
import { LoginForm } from "@/components/auth/LoginForm";
import { LandingPage } from "./LandingPage";
import { ProductPage } from "./ProductPage";
import type { AuthMode } from "./shared";

/**
 * What signed-out visitors see: the landing page (any route) or the product
 * page (#/product). Sign in / sign up open the auth card over the page; once
 * signed in, AuthGate renders the app at whatever route the visitor was on.
 */
export default function PublicSite() {
  const { pathname } = useLocation();
  const signupEnabled = useAuthStore((s) => s.signupEnabled);
  // A buyer sent here by AWS Marketplace (/?aws=1) starts on the sign-up card
  const [auth, setAuth] = useState<AuthMode | null>(() =>
    new URLSearchParams(window.location.search).has("aws") ? (signupEnabled ? "signup" : "login") : null,
  );

  useEffect(() => {
    window.scrollTo(0, 0);
  }, [pathname]);

  const openAuth = (mode: AuthMode) => setAuth(mode === "signup" && !signupEnabled ? "login" : mode);

  return (
    <div className="min-h-screen bg-[#F3F6F9] font-sans text-[#0F1B2A]">
      {pathname === "/product" ? <ProductPage openAuth={openAuth} /> : <LandingPage openAuth={openAuth} />}
      {auth && <LoginForm key={auth} initialMode={auth} onClose={() => setAuth(null)} />}
    </div>
  );
}
