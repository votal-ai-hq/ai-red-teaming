import { useLocation, useNavigate } from "react-router";
import { useUIStore } from "@/stores/uiStore";
import { useAuthStore } from "@/stores/authStore";
import { Menu, PlusCircle } from "lucide-react";
import * as authApi from "@/api/auth";

const TITLES: Record<string, string> = {
  "/dashboard": "Dashboard",
  "/scans": "Scan Activity",
  "/new-scan": "Launch Scan",
  "/reports": "Reports",
  "/risk": "Risk Analysis",
  "/compliance": "Compliance",
  "/activity-log": "Activity Log",
  "/policies": "Policies",
  "/datasets": "Datasets",
  "/evaluations": "Evaluations",
  "/settings": "Settings",
};

function getTitle(pathname: string) {
  for (const [prefix, title] of Object.entries(TITLES)) {
    if (pathname.startsWith(prefix)) return title;
  }
  return "Dashboard";
}

export function TopBar() {
  const location = useLocation();
  const navigate = useNavigate();
  const toggleNav = useUIStore((s) => s.toggleNav);
  const { user, authMode, logout } = useAuthStore();

  const handleLogout = async () => {
    try {
      await authApi.logout();
    } catch {
      // ignore
    }
    logout();
  };

  const initials = user?.username
    ? user.username.slice(0, 2).toUpperCase()
    : "?";

  return (
    <header className="h-12 shrink-0 flex items-center gap-3 px-4 border-b border-border bg-card sticky top-0 z-20">
      <button
        onClick={toggleNav}
        aria-label="Toggle navigation"
        className="w-8 h-8 flex items-center justify-center rounded-lg text-muted-foreground hover:text-foreground hover:bg-secondary transition-colors"
      >
        <Menu className="w-[18px] h-[18px]" />
      </button>

      <h1 className="text-[15px] font-semibold text-foreground tracking-tight">
        {getTitle(location.pathname)}
      </h1>

      {/* spacer */}

      <div className="flex-1" />

      {/* Pages that have their own "New scan" action don't need a second one */}
      {!location.pathname.startsWith("/new-scan") &&
        !location.pathname.startsWith("/scans") && (
        <button
          onClick={() => navigate("/new-scan")}
          className="inline-flex h-8 items-center gap-1.5 rounded-lg bg-primary px-3 text-[13px] font-semibold text-primary-foreground hover:bg-primary/90 transition-colors"
        >
          <PlusCircle className="w-4 h-4" />
          Launch scan
        </button>
      )}

      {(authMode === "simple" || authMode === "oidc") && user && (
        <div className="flex items-center gap-2.5 text-sm text-muted-foreground">
          <div className="w-7 h-7 rounded-full bg-accent flex items-center justify-center text-[11px] font-semibold text-accent-foreground">
            {initials}
          </div>
          <span className="hidden md:inline">{user.username}</span>
          <button
            onClick={handleLogout}
            className="h-8 px-3 text-xs rounded-lg border border-border bg-card text-foreground hover:bg-secondary transition-colors"
          >
            Sign out
          </button>
        </div>
      )}
    </header>
  );
}
