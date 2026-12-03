"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { supabase } from "../../lib/supabase";
import { isSessionExpired, SESSION_EXPIRED_MESSAGE } from "../../lib/sessionPolicy";

const MASTER_ADMIN_EMAIL = String(process.env.NEXT_PUBLIC_PLATFORM_OWNER_EMAIL || "").trim().toLowerCase();
const SESSION_TIMEOUT_MS = 8000;
const PROFILE_TIMEOUT_MS = 10000;

const navItems = [
  { label: "Dashboard", href: "/", permission: "dashboard", icon: "dashboard" },
  { label: "Team Engagement", href: "/engagement", permission: "dashboard", icon: "team" },
  { label: "Run Audit", href: "/run", permission: "run_audit", icon: "spark" },
  { label: "Results", href: "/results", permission: "results", icon: "results" },
  { label: "Admin", href: "/admin", permission: "admin", icon: "shield" },
];

const ADMIN_NAV_GROUPS = [
  {
    label: "Control",
    items: [
      { key: "overview", label: "Overview", icon: "grid", permission: "admin_overview" },
      { key: "overview-report", label: "Overview Report", icon: "results", permission: "admin_overview_report", ownerOnly: true },
      { key: "automatic-audit", label: "Automatic Audit Run", icon: "clock", permission: "admin_overview_report", ownerOnly: true },
    ],
  },
  {
    label: "AI Control",
    items: [
      { key: "prompt", label: "Prompt", icon: "prompt", permission: "admin_prompt" },
      { key: "snippets", label: "Calibration Snippets", icon: "spark", permission: "admin_snippets" },
    ],
  },
  {
    label: "Quality Review",
    items: [
      { key: "disputes", label: "Dispute Management", icon: "alert", permission: "admin_disputes" },
    ],
  },
  {
    label: "People & Access",
    items: [
      { key: "roles", label: "Roles & Permissions", icon: "shield", permission: "admin_roles" },
      { key: "supervisor-teams", label: "Supervisor Teams", icon: "team", permission: "admin_supervisor_teams" },
      { key: "mappings", label: "Agent Mappings", icon: "link", permission: "admin_mappings" },
    ],
  },
  {
    label: "Security & System",
    items: [
      { key: "api-vault", label: "API Vault", icon: "key", permission: "admin_api_vault" },
      { key: "activity-logs", label: "Activity Logs", icon: "clock", permission: "admin_activity_logs" },
      { key: "developer-keys", label: "Developer Keys", icon: "key", permission: "admin_api_vault", ownerOnly: true },
      { key: "owner-password", label: "Owner Password", icon: "key", permission: "admin_api_vault", ownerOnly: true },
    ],
  },
];

const DEFAULT_ROLE_PERMISSIONS = {
  master_admin: {
    page_dashboard: true,
    page_results: true,
    page_run_audit: true,
    page_admin: true,
    admin_overview: true,
    admin_prompt: true,
    admin_disputes: true,
    admin_snippets: true,
    admin_supervisor_teams: true,
    admin_mappings: true,
    admin_activity_logs: true,
    admin_roles: false,
    admin_api_vault: false,
  },
  supervisor_admin: {
    page_dashboard: true,
    page_results: true,
    page_run_audit: false,
    page_admin: false,
  },
  co_admin: {
    page_dashboard: true,
    page_results: true,
    page_run_audit: false,
    page_admin: true,
    admin_overview: true,
    admin_prompt: true,
    admin_supervisor_teams: true,
    admin_mappings: true,
    admin_disputes: false,
    admin_snippets: false,
    admin_activity_logs: false,
    admin_roles: false,
    admin_api_vault: false,
  },
  audit_runner: {
    page_dashboard: true,
    page_results: true,
    page_run_audit: true,
    page_admin: false,
  },
  viewer: {
    page_dashboard: true,
    page_results: true,
    page_run_audit: false,
    page_admin: false,
  },
};

function isPlatformOwner(profile, session) {
  const email = normalizeEmail(profile?.email || session?.user?.email);
  return Boolean(MASTER_ADMIN_EMAIL && email === MASTER_ADMIN_EMAIL);
}

function getRoleKey(profile) {
  return String(profile?.role || "viewer").trim().toLowerCase();
}

function getPermissionSet(profile, session) {
  if (isPlatformOwner(profile, session)) {
    return {
      page_dashboard: true,
      page_results: true,
      page_run_audit: true,
      page_admin: true,
      admin_overview: true,
      admin_prompt: true,
      admin_api_vault: true,
      admin_disputes: true,
      admin_snippets: true,
      admin_supervisor_teams: true,
      admin_roles: true,
      admin_mappings: true,
      admin_activity_logs: true,
      admin_overview_report: true,
    };
  }

  return {
    ...(DEFAULT_ROLE_PERMISSIONS[getRoleKey(profile)] || DEFAULT_ROLE_PERMISSIONS.viewer),
    ...(profile?.permissions || {}),
  };
}

function hasPermission(profile, session, permission) {
  if (!profile?.is_active) return false;
  return Boolean(getPermissionSet(profile, session)[permission]);
}

function getAdminNavItems(profile, session) {
  return ADMIN_NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) =>
      item.ownerOnly ? isPlatformOwner(profile, session) : hasPermission(profile, session, item.permission)
    ),
  })).filter((group) => group.items.length > 0);
}

// The last verified profile is kept for the life of the tab so a reload shows
// the app immediately; the server check still runs every time and replaces it.
function readCachedProfile(userId) {
  try {
    const saved = JSON.parse(window.sessionStorage.getItem(`platform-profile-cache:${userId}`) || "null");
    if (!saved?.profile || Date.now() - Number(saved.savedAt || 0) > 6 * 3600000) return null;
    return saved.profile;
  } catch (_error) {
    return null;
  }
}

function writeCachedProfile(userId, profile) {
  try {
    if (profile) window.sessionStorage.setItem(`platform-profile-cache:${userId}`, JSON.stringify({ savedAt: Date.now(), profile }));
    else window.sessionStorage.removeItem(`platform-profile-cache:${userId}`);
  } catch (_error) {
    // Storage may be blocked; the app simply waits for the server check.
  }
}

// Result data kept on this device for fast loading is removed whenever the
// user signs out or the daily session ends.
function clearLocalDataCaches() {
  try {
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith("cx-insights-dashboard-cache") || key.startsWith("cx-insights-results-cache") || key.startsWith("platform-profile-cache")) window.localStorage.removeItem(key);
    }
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith("platform-profile-cache")) window.sessionStorage.removeItem(key);
    }
  } catch (_error) {
    // Storage may be blocked; nothing else depends on it.
  }
}

function withTimeout(promise, label, timeoutMs = SESSION_TIMEOUT_MS) {
  let timeoutId;

  const timeoutPromise = new Promise((_, reject) => {
    timeoutId = setTimeout(() => {
      reject(new Error(`${label} took too long. Please refresh once or sign in again.`));
    }, timeoutMs);
  });

  return Promise.race([promise, timeoutPromise]).finally(() => {
    clearTimeout(timeoutId);
  });
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeText(value) {
  return String(value || "").trim();
}

function buildFallbackProfile(user) {
  const email = normalizeEmail(user?.email);

  if (MASTER_ADMIN_EMAIL && email === MASTER_ADMIN_EMAIL) {
    return {
      id: user.id,
      email,
      full_name: user.user_metadata?.full_name || "Faiyaz Muhtasim Ahmed",
      role: "master_admin",
      can_run_tests: true,
      is_active: true,
    };
  }

  if (email.endsWith("@nextventures.io")) {
    return {
      id: user.id,
      email,
      full_name:
        normalizeText(user.user_metadata?.full_name) ||
        normalizeText(user.user_metadata?.name) ||
        "",
      role: "viewer",
      can_run_tests: false,
      is_active: true,
    };
  }

  return null;
}

function roleLabel(role, email = "") {
  if (MASTER_ADMIN_EMAIL && normalizeEmail(email) === MASTER_ADMIN_EMAIL) return "Platform Owner";

  const value = String(role || "viewer").replaceAll("_", " ");

  return value
    .split(" ")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function getAvatarUrl(profile, session) {
  const candidates = [
    session?.user?.user_metadata?.avatar_url,
    session?.user?.user_metadata?.picture,
    session?.user?.identities?.[0]?.identity_data?.avatar_url,
    session?.user?.identities?.[0]?.identity_data?.picture,
    profile?.avatar_url,
  ];

  for (const value of candidates) {
    const normalized = normalizeText(value);
    if (normalized) return normalized;
  }

  return "";
}

async function postClientActivity(session, payload) {
  const token = session?.access_token;

  if (!token) return false;

  try {
    const response = await fetch("/api/admin/activity-logs", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
      keepalive: true,
    });
    return response.ok;
  } catch (_error) {
    // Activity logs should never block the user experience.
    return false;
  }
}

function SidebarIcon({ kind, active = false }) {
  const stroke = active ? "#22d3ee" : "#94a3b8";
  const glow = active ? "rgba(34, 211, 238, 0.22)" : "rgba(148, 163, 184, 0.08)";

  const shared = {
    width: 20,
    height: 20,
    viewBox: "0 0 24 24",
    fill: "none",
    xmlns: "http://www.w3.org/2000/svg",
    'aria-hidden': 'true',
  };

  if (kind === "grid") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <rect x="5" y="5" width="6" height="6" rx="1.5" stroke={stroke} strokeWidth="1.7" />
          <rect x="13" y="5" width="6" height="6" rx="1.5" stroke={stroke} strokeWidth="1.7" />
          <rect x="5" y="13" width="6" height="6" rx="1.5" stroke={stroke} strokeWidth="1.7" />
          <rect x="13" y="13" width="6" height="6" rx="1.5" stroke={stroke} strokeWidth="1.7" />
        </svg>
      </span>
    );
  }

  if (kind === "prompt") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <path d="M7 4.5H15.5L19 8V19.5H7V4.5Z" stroke={stroke} strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M15.5 4.7V8.2H18.8" stroke={stroke} strokeWidth="1.7" strokeLinejoin="round" />
          <path d="M10 12H16" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" />
          <path d="M10 15H14" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  if (kind === "key") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <circle cx="8.5" cy="12" r="3.2" stroke={stroke} strokeWidth="1.8" />
          <path d="M11.7 12H20" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M16 12V15" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M19 12V14" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  if (kind === "team") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <circle cx="9" cy="8" r="2.6" stroke={stroke} strokeWidth="1.7" />
          <circle cx="16" cy="9" r="2.1" stroke={stroke} strokeWidth="1.7" opacity="0.8" />
          <path d="M4.8 18C5.4 15.2 7 13.8 9 13.8C11 13.8 12.6 15.2 13.2 18" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" />
          <path d="M13.6 17.2C14.2 15.6 15.3 14.8 16.7 14.8C18.2 14.8 19.3 15.8 19.8 17.8" stroke={stroke} strokeWidth="1.7" strokeLinecap="round" opacity="0.8" />
        </svg>
      </span>
    );
  }

  if (kind === "link") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <path d="M9.5 7.5L10.8 6.2C12.4 4.6 15 4.6 16.6 6.2C18.2 7.8 18.2 10.4 16.6 12L15.3 13.3" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M14.5 16.5L13.2 17.8C11.6 19.4 9 19.4 7.4 17.8C5.8 16.2 5.8 13.6 7.4 12L8.7 10.7" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M9.8 14.2L14.2 9.8" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  if (kind === "clock") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <circle cx="12" cy="12" r="7" stroke={stroke} strokeWidth="1.8" />
          <path d="M12 8.5V12.4L14.8 14" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }

  if (kind === "alert") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <path d="M12 4.8L20 18.5H4L12 4.8Z" stroke={stroke} strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M12 9.4V13" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
          <path d="M12 16H12.02" stroke={stroke} strokeWidth="2.3" strokeLinecap="round" />
        </svg>
      </span>
    );
  }

  if (kind === "spark") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <path d="M12 3L13.7 8.3L19 10L13.7 11.7L12 17L10.3 11.7L5 10L10.3 8.3L12 3Z" stroke={stroke} strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M18.2 4.8L18.8 6.2L20.2 6.8L18.8 7.4L18.2 8.8L17.6 7.4L16.2 6.8L17.6 6.2L18.2 4.8Z" fill={stroke} />
        </svg>
      </span>
    );
  }

  if (kind === "results") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <rect x="4.5" y="5" width="15" height="14" rx="3" stroke={stroke} strokeWidth="1.8" />
          <path d="M8 14L10.8 11.2L12.9 13.3L16 10.2" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          <circle cx="8" cy="14" r="1" fill={stroke} />
          <circle cx="10.8" cy="11.2" r="1" fill={stroke} />
          <circle cx="12.9" cy="13.3" r="1" fill={stroke} />
          <circle cx="16" cy="10.2" r="1" fill={stroke} />
        </svg>
      </span>
    );
  }

  if (kind === "shield") {
    return (
      <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
        <svg {...shared}>
          <path d="M12 3.8L18 6.1V11.3C18 15.1 15.6 18.5 12 20.2C8.4 18.5 6 15.1 6 11.3V6.1L12 3.8Z" stroke={stroke} strokeWidth="1.8" strokeLinejoin="round" />
          <path d="M9.2 11.9L10.8 13.5L14.9 9.4" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </span>
    );
  }

  return (
    <span className="nav-link-icon" style={{ boxShadow: `inset 0 1px 0 rgba(255,255,255,0.08), 0 0 0 1px ${glow}` }}>
      <svg {...shared}>
        <path d="M5 12.5C5 8.35 8.35 5 12.5 5H18.5V11C18.5 15.15 15.15 18.5 11 18.5H5V12.5Z" stroke={stroke} strokeWidth="1.8" />
        <path d="M9 13.2H14.8" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
        <path d="M9 9.8H14" stroke={stroke} strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    </span>
  );
}

function ThemeToggleIcon({ isDark }) {
  if (isDark) {
    // Sun icon for "switch to light"
    return (
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
        <circle cx="12" cy="12" r="4.5" stroke="currentColor" strokeWidth="1.8" />
        <path d="M12 2.5V5M12 19V21.5M2.5 12H5M19 12H21.5M5.3 5.3L7.1 7.1M16.9 16.9L18.7 18.7M18.7 5.3L16.9 7.1M7.1 16.9L5.3 18.7" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      </svg>
    );
  }
  // Moon icon for "switch to dark"
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M21 12.79A9 9 0 1 1 11.21 3 7 7 0 0 0 21 12.79z" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function HamburgerIcon({ open }) {
  return (
    <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      {open ? (
        <>
          <path d="M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M6 6L18 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </>
      ) : (
        <>
          <path d="M4 7H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M4 12H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
          <path d="M4 17H20" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        </>
      )}
    </svg>
  );
}

function getInitials(nameOrEmail) {
  const value = String(nameOrEmail || "NV").trim();

  if (value.includes("@")) {
    return value.slice(0, 2).toUpperCase();
  }

  const parts = value.split(/\s+/).filter(Boolean);

  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }

  return value.slice(0, 2).toUpperCase();
}

function canRunAudits(profile, session) {
  return Boolean(
    profile?.is_active === true &&
      (hasPermission(profile, session, "page_run_audit") || profile?.can_run_tests === true)
  );
}

function canAccessAdmin(profile, session) {
  return Boolean(profile?.is_active === true && hasPermission(profile, session, "page_admin"));
}

function canViewResults(profile, session) {
  return Boolean(profile?.is_active === true && hasPermission(profile, session, "page_results"));
}

function canViewNavItem(item, profile, session) {
  if (item.permission === "dashboard") return hasPermission(profile, session, "page_dashboard") || true;
  if (item.permission === "results") return canViewResults(profile, session);
  if (item.permission === "run_audit") return canRunAudits(profile, session);
  if (item.permission === "admin") return canAccessAdmin(profile, session);

  return true;
}

function getLockReason(pathname, session, profile) {
  if (pathname === "/engagement" && !session?.user) {
    return { title: "Sign In Required", message: "Please sign in to view Team Engagement." };
  }

  if (pathname === "/run" && !session?.user) {
    return {
      title: "Sign In Required",
      message: "Please sign in with your NEXT Ventures account to visit Run Audit.",
    };
  }

  if (pathname === "/run" && !canRunAudits(profile, session)) {
    return {
      title: "Permission required",
      message:
        "Sorry, you do not have permission to visit this section. Please contact the Master Admin.",
    };
  }

  if (pathname === "/admin" && !session?.user) {
    return {
      title: "Sign In Required",
      message: "Please sign in with your NEXT Ventures account to visit Admin.",
    };
  }

  if (pathname === "/admin" && !canAccessAdmin(profile, session)) {
    return {
      title: "Admin Access Required",
      message:
        "Sorry, you do not have permission to visit this section. Please contact the Master Admin.",
    };
  }

  if (pathname === "/results" && !session?.user) {
    return {
      title: "Sign In Required",
      message: "Please sign in with your NEXT Ventures account to visit Results.",
    };
  }

  if (pathname === "/results" && !canViewResults(profile, session)) {
    return {
      title: "Access required",
      message:
        "Sorry, you do not have permission to visit this section. Please contact the Master Admin.",
    };
  }

  return null;
}


function PlatformLogo({ size = "normal" }) {
  return (
    <div className={`platform-logo ${size}`} aria-hidden="true">
      <svg className="next-logo-glyph" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M35 6L15 35H29L23 58L49 25H34L35 6Z" fill="currentColor" />
      </svg>
    </div>
  );
}

function ConnectedLaunchGears() {
  return (
    <div className="launch-brand-visual" aria-hidden="true">
      <div className="platform-logo launch-logo">
        <svg className="next-logo-glyph" viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path d="M35 6L15 35H29L23 58L49 25H34L35 6Z" fill="currentColor" />
        </svg>
      </div>
      <span className="launch-logo-ring" />
    </div>
  );
}

function LaunchScreen({ title = "Preparing your workspace", subtitle = "Checking session and preparing the platform." }) {
  return (
    <div className="auth-stage">
      <div className="auth-bg-grid" />
      <div className="launch-card compact-launch">
        <ConnectedLaunchGears />
        <h1>{title}</h1>
        <span>{subtitle}</span>
        <div className="launch-progress">
          <i />
        </div>
      </div>

      <style dangerouslySetInnerHTML={{ __html: appShellStyles }} />
    </div>
  );
}

function LoginScreen({ authMessage, onGoogleLogin, onOwnerPasswordLogin }) {
  const [ownerPassword, setOwnerPassword] = useState("");
  const [showOwnerPassword, setShowOwnerPassword] = useState(false);
  const [passwordBusy, setPasswordBusy] = useState(false);
  async function submitOwnerPassword(event) {
    event.preventDefault();
    if (passwordBusy || !ownerPassword) return;
    setPasswordBusy(true);
    try { await onOwnerPasswordLogin(ownerPassword); }
    finally { setOwnerPassword(""); setPasswordBusy(false); }
  }
  return (
    <div className="auth-stage">
      <div className="auth-bg-grid" />

      <section className="login-card">
        <div className="login-orb orb-a" />
        <div className="login-orb orb-b" />

        <div className="login-brand">
          <PlatformLogo size="large" />
          <div>
            <p>NEXT Ventures</p>
            <h1>Audit Intelligence</h1>
            <span>Secure review intelligence, client sentiment, and resolution tracking.</span>
          </div>
        </div>

        <div className="login-copy">
          <span>Secure access</span>
          <h2>Sign in to continue</h2>
          <p>
            Use your NEXT Ventures Google account to access your assigned dashboard, results, audit workflow, and admin controls.
          </p>

          {authMessage ? <div className="login-warning">{authMessage}</div> : null}

          <button type="button" className="login-google-btn" onClick={onGoogleLogin}>
            <svg viewBox="0 0 24 24" aria-hidden="true">
              <path fill="#4285F4" d="M21.6 12.23c0-.76-.07-1.49-.2-2.19H12v4.14h5.38c-.23 1.25-.94 2.31-2 3.02v2.51h3.24c1.9-1.75 2.98-4.32 2.98-7.48z" />
              <path fill="#34A853" d="M12 22c2.7 0 4.96-.9 6.62-2.43l-3.24-2.51c-.9.6-2.04.96-3.38.96-2.6 0-4.8-1.76-5.59-4.12H3.06v2.59C4.71 19.75 8.08 22 12 22z" />
              <path fill="#FBBC05" d="M6.41 13.9c-.2-.6-.31-1.24-.31-1.9s.11-1.3.31-1.9V7.51H3.06A9.98 9.98 0 0 0 2 12c0 1.61.39 3.14 1.06 4.49l3.35-2.59z" />
              <path fill="#EA4335" d="M12 5.98c1.47 0 2.79.51 3.82 1.5l2.87-2.87C16.95 2.99 14.69 2 12 2 8.08 2 4.71 4.25 3.06 7.51l3.35 2.59C7.2 7.74 9.4 5.98 12 5.98z" />
            </svg>
            Sign in with Google
          </button>

          {MASTER_ADMIN_EMAIL ? <div className="owner-login-option">
            <button type="button" className="owner-login-toggle" onClick={() => setShowOwnerPassword((current) => !current)} aria-expanded={showOwnerPassword}>Platform owner password sign-in</button>
            {showOwnerPassword ? <form onSubmit={submitOwnerPassword} className="owner-login-form">
              <label>Owner email<input type="email" value={MASTER_ADMIN_EMAIL} readOnly autoComplete="username" /></label>
              <label>Password<input type="password" value={ownerPassword} onChange={(event) => setOwnerPassword(event.target.value)} autoComplete="current-password" required /></label>
              <button type="submit" disabled={passwordBusy || !ownerPassword}>{passwordBusy ? "Signing in…" : "Sign in as owner"}</button>
            </form> : null}
          </div> : null}
          <small>Only nextventures.io accounts can continue.</small>
        </div>
      </section>

      <style dangerouslySetInnerHTML={{ __html: appShellStyles }} />
    </div>
  );
}

function AppShellClientInner({ children }) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const profileMenuRef = useRef(null);
  const notificationRef = useRef(null);
  const sidebarRef = useRef(null);
  const authRunIdRef = useRef(0);
  const lastAuthUserIdRef = useRef("");
  const recordedSignInRef = useRef("");

  const [session, setSession] = useState(null);
  const [profile, setProfile] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [profileOpen, setProfileOpen] = useState(false);
  const [authMessage, setAuthMessage] = useState("");
  const [sessionNotice, setSessionNotice] = useState("");
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [isDarkTheme, setIsDarkTheme] = useState(true);
  const [notifications, setNotifications] = useState([]);
  const [notificationOpen, setNotificationOpen] = useState(false);
  const [notificationLoading, setNotificationLoading] = useState(false);

  // ── Theme init & persistence ──
  useEffect(() => {
    try {
      const stored = localStorage.getItem("theme");
      const prefersDark = window.matchMedia("(prefers-color-scheme: dark)").matches;
      const useDark = stored ? stored === "dark" : prefersDark;
      setIsDarkTheme(useDark);
      document.documentElement.setAttribute("data-theme", useDark ? "dark" : "light");
    } catch (_) {
      // localStorage unavailable, stay dark
    }
  }, []);

  function toggleTheme() {
    const next = !isDarkTheme;
    setIsDarkTheme(next);
    try {
      localStorage.setItem("theme", next ? "dark" : "light");
    } catch (_) {}
    document.documentElement.setAttribute("data-theme", next ? "dark" : "light");
  }

  // ── Close mobile nav on route change ──
  useEffect(() => {
    setMobileNavOpen(false);
  }, [pathname]);

  // ── Close mobile nav on outside click ──
  useEffect(() => {
    function handleOutsideClick(event) {
      if (!sidebarRef.current) return;
      if (!sidebarRef.current.contains(event.target) && !event.target.closest(".hamburger-btn")) {
        setMobileNavOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  const displayName = useMemo(() => {
    return (
      profile?.full_name ||
      session?.user?.user_metadata?.full_name ||
      session?.user?.email ||
      "Guest user"
    );
  }, [profile, session]);

  const displayAvatarUrl = useMemo(() => getAvatarUrl(profile, session), [profile, session]);
  const displayEmail = session?.user?.email || profile?.email || "";
  const unreadNotificationCount = notifications.filter((item) => !item.read_at).length;
  const lockReason = getLockReason(pathname, session, profile);
  const pageLocked = Boolean(!authLoading && lockReason);
  const activeAdminSection = searchParams.get("section") || "overview";
  const adminNavGroups = getAdminNavItems(profile, session);

  async function loadProfile(nextSession) {
    const user = nextSession?.user;

    if (!user) {
      return { profile: null, message: "" };
    }

    const email = normalizeEmail(user.email);
    const domain = email.split("@")[1] || "";

    if (domain !== "nextventures.io" && domain !== "wearenext.io") {
      return {
        profile: null,
        message: "Only nextventures.io or wearenext.io accounts are allowed.",
      };
    }

    const fallbackProfile = buildFallbackProfile(user);
    let profileSyncError = "";

    if (nextSession?.access_token) {
      try {
        const response = await withTimeout(
          fetch("/api/auth/profile", {
            method: "GET",
            headers: {
              Authorization: `Bearer ${nextSession.access_token}`,
            },
            cache: "no-store",
          }),
          "Profile sync",
          PROFILE_TIMEOUT_MS
        );

        const data = await response.json().catch(() => null);

        if (response.ok && data?.ok && data?.profile) {
          return {
            profile: data.profile,
            message: "",
          };
        }

        profileSyncError = data?.error || "Profile sync did not return a usable profile.";
      } catch (error) {
        profileSyncError =
          error instanceof Error ? error.message : "Profile sync failed.";
      }
    }

    try {
      const byId = await withTimeout(
        supabase
          .from("profiles")
          .select("id, email, full_name, role, can_run_tests, is_active")
          .eq("id", user.id)
          .maybeSingle(),
        "Profile check by user ID",
        PROFILE_TIMEOUT_MS
      );

      if (byId?.data) {
        if (email === MASTER_ADMIN_EMAIL) {
          return {
            profile: {
              ...byId.data,
              email,
              role: "master_admin",
              can_run_tests: true,
              is_active: true,
            },
            message: "",
          };
        }

        return { profile: byId.data, message: profileSyncError };
      }

      const byEmail = await withTimeout(
        supabase
          .from("profiles")
          .select("id, email, full_name, role, can_run_tests, is_active")
          .ilike("email", email)
          .limit(1),
        "Profile check by email",
        PROFILE_TIMEOUT_MS
      );

      const emailProfile = Array.isArray(byEmail?.data) ? byEmail.data[0] : null;

      if (emailProfile) {
        if (email === MASTER_ADMIN_EMAIL) {
          return {
            profile: {
              ...emailProfile,
              email,
              role: "master_admin",
              can_run_tests: true,
              is_active: true,
            },
            message: "",
          };
        }

        return { profile: emailProfile, message: profileSyncError };
      }

      if (fallbackProfile && email === MASTER_ADMIN_EMAIL) {
        return { profile: fallbackProfile, message: "" };
      }

      return {
        profile: null,
        message:
          profileSyncError ||
          "Signed in, but this account has not been granted access yet.",
      };
    } catch (error) {
      if (fallbackProfile && email === MASTER_ADMIN_EMAIL) {
        return { profile: fallbackProfile, message: "" };
      }

      return {
        profile: null,
        message:
          profileSyncError ||
          (error instanceof Error
            ? error.message
            : "Signed in, but profile loading failed."),
      };
    }
  }

  async function completeSessionCheck(nextSession, runId) {
    if (runId !== authRunIdRef.current) return;

    setSession(nextSession || null);
    lastAuthUserIdRef.current = nextSession?.user?.id || "";

    if (!nextSession?.user) {
      setProfile(null);
      setAuthMessage("");
      setAuthLoading(false);
      return;
    }

    const cachedProfile = readCachedProfile(nextSession.user.id);
    if (cachedProfile) {
      setProfile(cachedProfile);
      setAuthMessage("");
      setAuthLoading(false);
      loadProfile(nextSession)
        .then((result) => {
          if (runId !== authRunIdRef.current) return;
          writeCachedProfile(nextSession.user.id, result.profile);
          setProfile(result.profile);
          setAuthMessage(result.message);
        })
        .catch(() => null);
      return;
    }

    const result = await loadProfile(nextSession);

    if (runId !== authRunIdRef.current) return;

    writeCachedProfile(nextSession.user.id, result.profile);
    setProfile(result.profile);
    setAuthMessage(result.message);
    setAuthLoading(false);
  }

  useEffect(() => {
    let active = true;

    async function init() {
      const runId = authRunIdRef.current + 1;
      authRunIdRef.current = runId;

      setAuthLoading(true);
      setAuthMessage("");

      try {
        const {
          data: { session: currentSession },
        } = await withTimeout(
          supabase.auth.getSession(),
          "Session check",
          SESSION_TIMEOUT_MS
        );

        if (!active) return;

        // Daily sign-in: a stored session older than the allowed age is ended
        // before the app renders, so nobody lands in a stale session.
        if (currentSession?.access_token && isSessionExpired(currentSession.access_token, currentSession.user?.last_sign_in_at)) {
          setSessionNotice(SESSION_EXPIRED_MESSAGE);
          await supabase.auth.signOut({ scope: "local" }).catch(() => null);
          await completeSessionCheck(null, runId);
          return;
        }

        await completeSessionCheck(currentSession || null, runId);
      } catch (error) {
        if (!active || runId !== authRunIdRef.current) return;

        setSession(null);
        setProfile(null);
        setAuthMessage(
          error instanceof Error
            ? error.message
            : "Could not complete session check."
        );
        setAuthLoading(false);
      }
    }

    init();

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, newSession) => {
      if (!active) return;

      if (event === "SIGNED_OUT") clearLocalDataCaches();

      const isSameSignedInUser =
        event === "SIGNED_IN" &&
        newSession?.user?.id &&
        newSession.user.id === lastAuthUserIdRef.current;
      const isBackgroundRefresh = event === "TOKEN_REFRESHED" || event === "USER_UPDATED" || isSameSignedInUser;

      if (isBackgroundRefresh) {
        setSession(newSession || null);
        lastAuthUserIdRef.current = newSession?.user?.id || "";

        if (!newSession?.user) {
          setProfile(null);
          setAuthMessage("");
          setAuthLoading(false);
          return;
        }

        window.setTimeout(() => {
          loadProfile(newSession)
            .then((result) => {
              if (!active) return;
              setProfile(result.profile);
              setAuthMessage(result.message);
              setAuthLoading(false);
            })
            .catch((error) => {
              if (!active) return;
              setProfile(buildFallbackProfile(newSession?.user) || null);
              setAuthMessage(
                error instanceof Error
                  ? error.message
                  : "Could not refresh profile quietly."
              );
              setAuthLoading(false);
            });
        }, 0);

        return;
      }

      const runId = authRunIdRef.current + 1;
      authRunIdRef.current = runId;

      setAuthLoading(true);
      setAuthMessage("");

      window.setTimeout(() => {
        completeSessionCheck(newSession || null, runId).catch((error) => {
          if (!active || runId !== authRunIdRef.current) return;

          setSession(newSession || null);
          setProfile(buildFallbackProfile(newSession?.user) || null);
          setAuthMessage(
            error instanceof Error
              ? error.message
              : "Could not complete session check."
          );
          setAuthLoading(false);
        });
      }, 0);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  // While signed in, re-check the daily limit every minute and whenever the
  // tab becomes visible again (laptops that slept overnight, long-open tabs).
  useEffect(() => {
    if (!session?.access_token) return undefined;
    setSessionNotice("");
    const token = session.access_token;
    const lastSignInAt = session.user?.last_sign_in_at;
    function enforceDailySignIn() {
      if (!isSessionExpired(token, lastSignInAt)) return;
      setSessionNotice(SESSION_EXPIRED_MESSAGE);
      supabase.auth.signOut({ scope: "local" }).catch(() => null);
    }
    enforceDailySignIn();
    const intervalId = window.setInterval(enforceDailySignIn, 60 * 1000);
    document.addEventListener("visibilitychange", enforceDailySignIn);
    window.addEventListener("focus", enforceDailySignIn);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", enforceDailySignIn);
      window.removeEventListener("focus", enforceDailySignIn);
    };
  }, [session?.access_token, session?.user?.last_sign_in_at]);

  useEffect(() => {
    function handleOutsideClick(event) {
      if (profileMenuRef.current && !profileMenuRef.current.contains(event.target)) setProfileOpen(false);
      if (notificationRef.current && !notificationRef.current.contains(event.target)) setNotificationOpen(false);
    }

    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  async function loadNotifications(activeSession = session) {
    if (!activeSession?.access_token) return;
    setNotificationLoading(true);
    try {
      const requestNotifications = (accessToken) => fetch("/api/notifications", {
        headers: { Authorization: `Bearer ${accessToken}` },
        cache: "no-store",
      });
      let response = await requestNotifications(activeSession.access_token);
      if (response.status === 401) {
        const refreshed = await supabase.auth.refreshSession();
        const refreshedSession = refreshed?.data?.session || null;
        if (refreshedSession?.access_token) {
          setSession(refreshedSession);
          response = await requestNotifications(refreshedSession.access_token);
        }
      }
      const payload = await response.json().catch(() => null);
      if (response.ok && payload?.ok) setNotifications(Array.isArray(payload.notifications) ? payload.notifications : []);
    } finally {
      setNotificationLoading(false);
    }
  }

  async function markNotificationsRead(ids = [], markAll = false) {
    if (!session?.access_token) return;
    await fetch("/api/notifications", {
      method: "PATCH",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` },
      body: JSON.stringify({ ids, mark_all: markAll }),
    }).catch(() => null);
    const now = new Date().toISOString();
    setNotifications((current) => current.map((item) => markAll || ids.includes(item.id) ? { ...item, read_at: item.read_at || now } : item));
  }

  function openNotification(item) {
    if (!item.read_at) markNotificationsRead([item.id]);
    setNotificationOpen(false);
    if (item.conversation_id) {
      window.dispatchEvent(new CustomEvent("open-conversation-preview", { detail: { conversationId: item.conversation_id, resultId: item.result_id || null } }));
    }
    if (item.href) router.push(item.href);
  }

  useEffect(() => {
    if (!session?.access_token) {
      setNotifications([]);
      return undefined;
    }
    loadNotifications(session);
    const intervalId = window.setInterval(() => loadNotifications(session), 60 * 1000);
    const onFocus = () => loadNotifications(session);
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", onFocus);
    };
  }, [session?.access_token]);

  useEffect(() => {
    if (!session?.access_token) return undefined;

    try {
      const key = `platform-last-page:${session.user?.id || "unknown"}`;
      const page = pathname || "/";
      if (window.sessionStorage.getItem(key) !== page) {
        window.sessionStorage.setItem(key, page);
        postClientActivity(session, { action_type: "page_viewed", page });
      }
    } catch (_error) {
      postClientActivity(session, { action_type: "page_viewed", page: pathname || "/" });
    }

    const intervalId = window.setInterval(() => {
      postClientActivity(session, {
        action_type: "session_heartbeat",
        page: pathname || "/",
      });
    }, 60 * 1000);

    return () => window.clearInterval(intervalId);
  }, [pathname, session?.access_token]);

  useEffect(() => {
    if (!session?.access_token || !session?.user?.id) return;
    try {
      const pending = JSON.parse(window.sessionStorage.getItem("platform-explicit-oauth-sign-in") || "null");
      if (!pending || Date.now() - Number(pending.startedAt || 0) > 15 * 60 * 1000) return;
      const returnUrl = new URL(window.location.href);
      if (returnUrl.searchParams.get("explicitSignIn") !== pending.id || returnUrl.searchParams.has("error")) return;
      if (recordedSignInRef.current === pending.id) return;
      recordedSignInRef.current = pending.id;
      // The sign-in itself is recorded by the server from the verified
      // authentication time (see /api/auth/profile), so it cannot be missed or
      // duplicated by this page. Only tidy the return URL here.
      window.sessionStorage.removeItem("platform-explicit-oauth-sign-in");
      returnUrl.searchParams.delete("explicitSignIn");
      window.history.replaceState({}, "", `${returnUrl.pathname}${returnUrl.search}${returnUrl.hash}`);
    } catch (_error) {
      // A blocked session store cannot affect authentication.
    }
  }, [session?.user?.id, session?.access_token]);


  async function handleGoogleLogin() {
    setAuthMessage("");

    let signInIntentId = "";
    try {
      signInIntentId = window.crypto.randomUUID();
      window.sessionStorage.setItem("platform-explicit-oauth-sign-in", JSON.stringify({ id: signInIntentId, startedAt: Date.now() }));
    } catch (_error) {}

    const redirectTo =
      typeof window !== "undefined" ? `${window.location.origin}${pathname}${signInIntentId ? `?explicitSignIn=${encodeURIComponent(signInIntentId)}` : ""}` : undefined;

    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo },
    });

    if (error) {
      try { window.sessionStorage.removeItem("platform-explicit-oauth-sign-in"); } catch (_error) {}
      setAuthMessage(error.message || "Google sign-in failed.");
    }
  }

  async function handleOwnerPasswordLogin(password) {
    setAuthMessage("");
    if (!MASTER_ADMIN_EMAIL || !password) { setAuthMessage("Owner password sign-in is unavailable."); return; }
    try {
      const { data, error } = await supabase.auth.signInWithPassword({ email: MASTER_ADMIN_EMAIL, password });
      if (error || !data?.session || normalizeEmail(data.user?.email) !== MASTER_ADMIN_EMAIL) {
        if (data?.session) await supabase.auth.signOut();
        setAuthMessage("The owner sign-in could not be completed. Check the password and try again.");
        return;
      }
      // Sign-in is recorded server-side from the verified authentication time.
    } catch (_error) {
      setAuthMessage("The owner sign-in could not be completed. Please try again.");
    }
  }

  async function handleLogout() {
    const signedOutSession = session;
    // Record the sign-out first: once the session is revoked the token is no
    // longer accepted, so a log sent afterwards would be rejected.
    await postClientActivity(signedOutSession, {
      action_type: "session_ended",
      page: pathname || "/",
    });
    const { error } = await supabase.auth.signOut();
    if (error) {
      setAuthMessage(error.message || "Could not sign out. Please try again.");
      return;
    }
    setSession(null);
    setProfile(null);
    setProfileOpen(false);
    router.push("/");
  }

  if (authLoading) {
    return (
      <LaunchScreen
        title="Preparing your workspace"
        subtitle="Checking session and preparing access."
      />
    );
  }

  if (!session?.user) {
    return <LoginScreen authMessage={authMessage || sessionNotice}onGoogleLogin={handleGoogleLogin} onOwnerPasswordLogin={handleOwnerPasswordLogin} />;
  }

  const SidebarContent = (
    <>
      <div className="brand-wrap">
        <div className="brand-badge">NEXT Ventures</div>

        <div className="brand-block">
          <div className="brand-mark" aria-hidden="true">
            <span className="brand-mark-halo" />
            <span className="brand-orbit orbit-one" />
            <span className="brand-orbit orbit-two" />
            <span className="brand-node node-one" />
            <span className="brand-node node-two" />
            <span className="brand-node node-three" />
            <div className="brand-mark-core">
              <svg viewBox="0 0 64 64" fill="none" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
                <path d="M16 12L34 12L26 29L40 29L18 52L25 36L13 36L16 12Z" fill="url(#brandGradientMain)" />
                <path d="M34 14L50 14L40 28L51 28L35 47L39 34L30 34L34 14Z" fill="url(#brandGradientAccent)" opacity="0.92" />
                <defs>
                  <linearGradient id="brandGradientMain" x1="13" y1="12" x2="44" y2="50" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#22D3EE" />
                    <stop offset="0.48" stopColor="#8B5CF6" />
                    <stop offset="1" stopColor="#EC4899" />
                  </linearGradient>
                  <linearGradient id="brandGradientAccent" x1="30" y1="14" x2="52" y2="44" gradientUnits="userSpaceOnUse">
                    <stop stopColor="#FDE047" />
                    <stop offset="1" stopColor="#F97316" />
                  </linearGradient>
                </defs>
              </svg>
            </div>
          </div>

          <div>
            <h1 className="brand-title">Audit Intelligence</h1>
            <p className="brand-subtitle">
              NEXT Ventures
            </p>
          </div>
        </div>
      </div>

      <nav className="nav">
        <div className="nav-section-label">Navigation</div>

        <div className="nav-list">
          {navItems.map((item) => {
            const allowed = canViewNavItem(item, profile, session);
            const active =
              item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);

            return (
              <Link
                key={item.href}
                href={item.href}
                className={`${active ? "nav-link active" : "nav-link"} ${
                  !allowed && session?.user ? "locked-nav" : ""
                }`}
              >
                <SidebarIcon kind={item.icon} active={active} />
                <span>{item.label}</span>
                {!allowed && session?.user ? <em>Locked</em> : null}
              </Link>
            );
          })}

          {pathname.startsWith("/admin") && adminNavGroups.length ? (
            <div className="admin-subnav" aria-label="Admin sections">
              {adminNavGroups.map((group) => (
                <div className="admin-subnav-group" key={group.label}>
                  <div className="admin-subnav-label">{group.label}</div>
                  {group.items.map((item) => {
                    const active = activeAdminSection === item.key;
                    return (
                      <Link
                        key={item.key}
                        href={`/admin?section=${item.key}`}
                        className={active ? "admin-subnav-link active" : "admin-subnav-link"}
                      >
                        <SidebarIcon kind={item.icon} active={active} />
                        <span>{item.label}</span>
                      </Link>
                    );
                  })}
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </nav>

      <div className="sidebar-mini developer-credit">
        <span>Developed by</span>
        <strong>Faiyaz Ahmed</strong>
      </div>
    </>
  );

  return (
    <div className="app-shell app-shell-root">
      <div className="app-bg">
        <div className="bg-orb orb-one" />
        <div className="bg-orb orb-two" />
        <div className="bg-orb orb-three" />
        <div className="bg-grid" />
        <div className="bg-vignette" />
      </div>

      {/* Mobile nav overlay */}
      {mobileNavOpen && (
        <div
          className="mobile-nav-overlay"
          onClick={() => setMobileNavOpen(false)}
          aria-hidden="true"
        />
      )}

      <div className="shell-frame">
        {/* Desktop sidebar */}
        <aside className="sidebar desktop-sidebar">
          {SidebarContent}
        </aside>

        {/* Mobile sidebar (slide-in) */}
        <aside
          ref={sidebarRef}
          className={`sidebar mobile-sidebar ${mobileNavOpen ? "mobile-sidebar-open" : ""}`}
          aria-hidden={!mobileNavOpen}
        >
          {SidebarContent}
        </aside>

        <div className="content-shell">
          <header className="topbar">
            {/* Mobile hamburger */}
            <button
              type="button"
              className="hamburger-btn"
              onClick={() => setMobileNavOpen((prev) => !prev)}
              aria-label={mobileNavOpen ? "Close navigation" : "Open navigation"}
              aria-expanded={mobileNavOpen}
            >
              <HamburgerIcon open={mobileNavOpen} />
            </button>

            <div className="topbar-titles">
              <div className="topbar-kicker">Internal quality platform</div>
              <div className="topbar-title">Review Approach, Client Sentiment & Resolution Status Tracking</div>
            </div>

            <div className="topbar-actions">
              {session?.user ? (
                <div ref={notificationRef} className="notification-wrap">
                  <button
                    type="button"
                    className="notification-button"
                    onClick={() => { setNotificationOpen((value) => !value); if (!notificationOpen) loadNotifications(session); }}
                    aria-label={`Notifications${unreadNotificationCount ? `, ${unreadNotificationCount} unread` : ""}`}
                    aria-expanded={notificationOpen}
                    title="Notifications"
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></svg>
                    {unreadNotificationCount ? <span>{unreadNotificationCount > 99 ? "99+" : unreadNotificationCount}</span> : null}
                  </button>
                  {notificationOpen ? (
                    <div className="notification-panel">
                      <div className="notification-panel-head">
                        <div><strong>Notifications</strong><small>{unreadNotificationCount ? `${unreadNotificationCount} unread` : "You are all caught up"}</small></div>
                        {unreadNotificationCount ? <button type="button" onClick={() => markNotificationsRead([], true)}>Mark all read</button> : null}
                      </div>
                      <div className="notification-list">
                        {notificationLoading && !notifications.length ? <div className="notification-empty">Loading notifications…</div> : null}
                        {notifications.map((item) => (
                          <button key={item.id} type="button" className={`notification-item ${item.read_at ? "read" : "unread"} ${item.severity || "info"}`} onClick={() => openNotification(item)}>
                            <i />
                            <span><strong>{item.title}</strong><small>{item.message}</small><em>{new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Dhaka", month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(item.created_at))} GMT+6</em></span>
                          </button>
                        ))}
                        {!notificationLoading && !notifications.length ? <div className="notification-empty">No notifications yet.</div> : null}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}
              {/* Theme toggle */}
              <button
                type="button"
                className="theme-toggle-btn"
                onClick={toggleTheme}
                aria-label={isDarkTheme ? "Switch to light mode" : "Switch to dark mode"}
                title={isDarkTheme ? "Switch to light mode" : "Switch to dark mode"}
              >
                <ThemeToggleIcon isDark={isDarkTheme} />
              </button>

              {/* Profile */}
              <div ref={profileMenuRef} className="profile-wrap">
                {authLoading ? (
                  <div className="profile-loading">Checking session</div>
                ) : session?.user ? (
                  <>
                    <button
                      type="button"
                      className="profile-button"
                      onClick={() => setProfileOpen((prev) => !prev)}
                    >
                      <span className="profile-avatar">
                        {displayAvatarUrl ? (
                          <img src={displayAvatarUrl} alt={displayName} className="profile-avatar-image" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                        ) : (
                          getInitials(displayName)
                        )}
                      </span>

                      <span className="profile-copy">
                        <strong>{displayName}</strong>
                        <small>{roleLabel(profile?.role, displayEmail)}</small>
                      </span>

                      <b className="profile-chevron">{profileOpen ? "▲" : "▼"}</b>
                    </button>

                    {profileOpen ? (
                      <div className="profile-menu">
                        <div className="profile-menu-head">
                          <span className="profile-avatar large">
                            {displayAvatarUrl ? (
                              <img src={displayAvatarUrl} alt={displayName} className="profile-avatar-image" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.display = "none"; }} />
                            ) : (
                              getInitials(displayName)
                            )}
                          </span>
                          <div>
                            <strong>{displayName}</strong>
                            <small>{displayEmail}</small>
                          </div>
                        </div>

                        <div className="profile-detail-grid">
                          <div>
                            <span>Role</span>
                            <strong>{roleLabel(profile?.role, displayEmail)}</strong>
                          </div>

                          <div>
                            <span>Run Audit</span>
                            <strong>{canRunAudits(profile, session) ? "Allowed" : "Locked"}</strong>
                          </div>

                          <div>
                            <span>Admin</span>
                            <strong>{canAccessAdmin(profile, session) ? "Allowed" : "Locked"}</strong>
                          </div>

                          <div>
                            <span>Status</span>
                            <strong>{profile?.is_active ? "Active" : "Inactive"}</strong>
                          </div>
                        </div>

                        <p className="profile-note">
                          Roles are controlled from Admin. Users cannot change their own role here.
                        </p>

                        {authMessage ? <p className="profile-warning">{authMessage}</p> : null}

                        <button type="button" className="signout-btn" onClick={handleLogout}>
                          Sign Out
                        </button>
                      </div>
                    ) : null}
                  </>
                ) : (
                  <button type="button" className="signin-btn" onClick={handleGoogleLogin}>
                    Sign In
                  </button>
                )}
              </div>
            </div>
          </header>

          <main className={pageLocked ? "page-content locked-content" : "page-content"}>
            <div className={pageLocked ? "blurred-page" : ""}>{children}</div>

            {pageLocked ? (
              <div className="locked-overlay">
                <div className="locked-card">
                  <div className="locked-orb" />
                  <span>Restricted Section</span>
                  <h2>{lockReason.title}</h2>
                  <p>{lockReason.message}</p>

                  {!session?.user ? (
                    <button type="button" className="signin-btn large" onClick={handleGoogleLogin}>
                      Sign in with Google
                    </button>
                  ) : (
                    <Link href="/" className="locked-link">
                      Return to dashboard
                    </Link>
                  )}
                </div>
              </div>
            ) : null}
          </main>
        </div>
      </div>

      <style dangerouslySetInnerHTML={{ __html: appShellStyles }} />
    </div>
  );
}

const appShellStyles = `

  .auth-stage {
    position: relative;
    min-height: 100vh;
    display: grid;
    place-items: center;
    overflow: hidden;
    padding: 30px;
    background:
      radial-gradient(circle at 14% 16%, rgba(34, 211, 238, 0.13), transparent 26%),
      radial-gradient(circle at 84% 18%, rgba(139, 92, 246, 0.2), transparent 28%),
      radial-gradient(circle at 52% 82%, rgba(236, 72, 153, 0.12), transparent 22%),
      linear-gradient(180deg, #030611 0%, #050918 48%, #02040b 100%);
  }

  .auth-bg-grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(255, 255, 255, 0.028) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255, 255, 255, 0.028) 1px, transparent 1px);
    background-size: 72px 72px;
    mask-image: radial-gradient(circle at center, rgba(255,255,255,0.44), transparent 72%);
    opacity: 0.42;
  }

  .platform-logo {
    position: relative;
    display: grid;
    place-items: center;
    width: 72px;
    height: 72px;
    flex: 0 0 auto;
    border-radius: 26px;
    overflow: hidden;
    background:
      radial-gradient(circle at 28% 22%, rgba(255,255,255,0.22), transparent 22%),
      linear-gradient(145deg, rgba(5, 12, 31, 0.98), rgba(15, 23, 42, 0.94));
    border: 1px solid rgba(125, 211, 252, 0.18);
    box-shadow:
      0 24px 60px rgba(18, 31, 67, 0.42),
      0 0 42px rgba(34, 211, 238, 0.15),
      inset 0 1px 0 rgba(255, 255, 255, 0.12),
      inset 0 0 42px rgba(45, 212, 191, 0.06);
  }

  .platform-logo.large {
    width: 96px;
    height: 96px;
    border-radius: 34px;
  }

  .platform-logo-halo {
    position: absolute;
    inset: 9px;
    border-radius: 22px;
    background: radial-gradient(circle at center, rgba(34, 211, 238, 0.14), rgba(139, 92, 246, 0.1), transparent 70%);
    filter: blur(7px);
  }

  .platform-logo-orbit,
  .platform-logo-node {
    position: absolute;
    pointer-events: none;
  }

  .platform-logo-orbit {
    border: 1px solid rgba(191, 219, 254, 0.32);
    border-radius: 999px;
  }

  .platform-logo .orbit-a {
    width: 78%;
    height: 38%;
    transform: rotate(-24deg);
    animation: orbitFloatA 4.8s ease-in-out infinite;
  }

  .platform-logo .orbit-b {
    width: 38%;
    height: 78%;
    transform: rotate(28deg);
    animation: orbitFloatB 5.4s ease-in-out infinite;
  }

  .platform-logo-node {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: #cffafe;
    box-shadow: 0 0 16px rgba(34, 211, 238, 0.88);
  }

  .platform-logo .node-a { top: 19%; right: 21%; }
  .platform-logo .node-b { left: 22%; bottom: 24%; }
  .platform-logo .node-c {
    right: 22%; bottom: 20%;
    background: #f0abfc;
    box-shadow: 0 0 16px rgba(217, 70, 239, 0.78);
  }

  .platform-logo-core {
    position: relative;
    z-index: 1;
    width: 52%;
    height: 52%;
    display: grid;
    place-items: center;
    filter: drop-shadow(0 0 18px rgba(139, 92, 246, 0.44));
  }

  .platform-logo-core svg {
    width: 100%;
    height: 100%;
    display: block;
  }

  .launch-card,
  .login-card {
    position: relative;
    z-index: 1;
    border: 1px solid rgba(255,255,255,0.1);
    background:
      radial-gradient(circle at 20% 0%, rgba(34, 211, 238, 0.1), transparent 30%),
      radial-gradient(circle at 90% 10%, rgba(139, 92, 246, 0.18), transparent 34%),
      linear-gradient(180deg, rgba(15, 23, 42, 0.92), rgba(5, 8, 20, 0.98));
    box-shadow:
      0 34px 110px rgba(0,0,0,0.52),
      inset 0 1px 0 rgba(255,255,255,0.06);
    backdrop-filter: blur(22px);
  }

  .launch-card {
    display: grid;
    justify-items: center;
    gap: 15px;
    width: min(620px, 92vw);
    padding: 44px;
    border-radius: 34px;
    text-align: center;
  }

  .launch-gear-visual {
    position: relative;
    width: 190px;
    height: 190px;
    border-radius: 44px;
    border: 1px solid rgba(147, 197, 253, 0.2);
    background:
      radial-gradient(circle at 30% 24%, rgba(255, 255, 255, 0.2), transparent 20%),
      linear-gradient(145deg, rgba(5, 12, 31, 0.98), rgba(15, 23, 42, 0.94));
    box-shadow:
      0 28px 74px rgba(15, 23, 42, 0.6),
      0 0 46px rgba(34, 211, 238, 0.14),
      inset 0 1px 0 rgba(255, 255, 255, 0.12);
  }

  .launch-gear-glow,
  .launch-gear-ring,
  .launch-gear,
  .launch-gear-dot {
    position: absolute;
    pointer-events: none;
  }

  .launch-gear-glow {
    inset: 20px;
    border-radius: 34px;
    background: radial-gradient(circle, rgba(34, 211, 238, 0.14), rgba(139, 92, 246, 0.12), transparent 70%);
    filter: blur(10px);
    animation: launchGearGlowPulse 2.4s ease-in-out infinite;
  }

  .launch-gear-ring {
    border-radius: 999px;
    border: 1px solid rgba(125, 211, 252, 0.18);
  }

  .launch-gear-ring.ring-one {
    inset: 28px 26px 30px 20px;
    animation: launchGearOrbitTilt 5.8s ease-in-out infinite;
  }

  .launch-gear-ring.ring-two {
    inset: 45px 18px 38px 42px;
    border-color: rgba(244, 114, 182, 0.18);
    animation: launchGearOrbitTiltReverse 4.8s ease-in-out infinite;
  }

  .launch-gear {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    font-family: Arial, Helvetica, sans-serif;
    line-height: 1;
    text-shadow: 0 14px 30px rgba(0, 0, 0, 0.5);
  }

  .launch-gear.gear-one {
    left: 34px; top: 60px;
    color: #8b5cf6;
    font-size: 86px;
    filter: drop-shadow(0 0 18px rgba(139, 92, 246, 0.34));
    animation: launchGearSpin 5s linear infinite;
  }

  .launch-gear.gear-two {
    left: 90px; top: 30px;
    color: #38bdf8;
    font-size: 76px;
    filter: drop-shadow(0 0 18px rgba(56, 189, 248, 0.32));
    animation: launchGearSpinReverse 4.2s linear infinite;
  }

  .launch-gear.gear-three {
    left: 104px; top: 104px;
    color: #ec4899;
    font-size: 54px;
    filter: drop-shadow(0 0 18px rgba(236, 72, 153, 0.3));
    animation: launchGearSpin 3.3s linear infinite;
  }

  .launch-gear-dot {
    width: 9px; height: 9px;
    border-radius: 999px;
    background: currentColor;
    box-shadow: 0 0 18px currentColor;
  }

  .launch-gear-dot.dot-one { top: 52px; right: 50px; color: #7dd3fc; }
  .launch-gear-dot.dot-two { bottom: 50px; right: 32px; color: #f9a8d4; }

  .launch-card p,
  .login-brand p,
  .login-copy span {
    margin: 0;
    color: #93b4ff;
    font-size: 14px;
    font-weight: 950;
    letter-spacing: 0.18em;
    text-transform: uppercase;
  }

  .launch-card h1 {
    margin: 8px 0 0;
    color: #ffffff;
    font-size: clamp(26px, 4vw, 46px);
    line-height: 0.98;
    letter-spacing: -0.06em;
  }

  .launch-card span {
    color: #aebbe1;
    line-height: 1.6;
  }

  .launch-progress {
    width: min(340px, 80vw);
    height: 7px;
    margin-top: 12px;
    overflow: hidden;
    border-radius: 999px;
    background: rgba(255,255,255,0.08);
  }

  .launch-progress i {
    display: block;
    width: 44%;
    height: 100%;
    border-radius: inherit;
    background: linear-gradient(90deg, #22d3ee, #8b5cf6, #ec4899);
    animation: progressSweep 1.45s ease-in-out infinite;
  }

  .login-card {
    width: min(1040px, 94vw);
    min-height: 610px;
    display: grid;
    grid-template-columns: minmax(0, 0.95fr) minmax(360px, 0.72fr);
    gap: 30px;
    align-items: stretch;
    padding: 34px;
    border-radius: 38px;
    overflow: hidden;
  }

  .login-orb {
    position: absolute;
    border-radius: 999px;
    filter: blur(60px);
    opacity: 0.72;
  }

  .login-orb.orb-a {
    width: 320px; height: 320px;
    top: -110px; right: -70px;
    background: rgba(139, 92, 246, 0.26);
  }

  .login-orb.orb-b {
    width: 300px; height: 300px;
    bottom: -120px; left: -80px;
    background: rgba(34, 211, 238, 0.12);
  }

  .login-brand,
  .login-copy {
    position: relative;
    z-index: 1;
  }

  .login-brand {
    display: flex;
    align-items: center;
    gap: 24px;
    padding: 28px;
    border-radius: 30px;
    background: rgba(255,255,255,0.035);
    border: 1px solid rgba(255,255,255,0.07);
  }

  .login-brand h1 {
    margin: 12px 0 10px;
    max-width: 560px;
    color: #ffffff;
    font-size: clamp(48px, 7vw, 84px);
    line-height: 0.9;
    letter-spacing: -0.08em;
  }

  .login-brand span {
    display: block;
    max-width: 520px;
    color: #aebbe1;
    font-size: 17px;
    line-height: 1.6;
  }

  .login-copy {
    align-self: center;
    padding: 28px;
    border-radius: 30px;
    background:
      radial-gradient(circle at top right, rgba(139, 92, 246, 0.16), transparent 36%),
      rgba(255,255,255,0.04);
    border: 1px solid rgba(255,255,255,0.08);
  }

  .login-copy h2 {
    margin: 14px 0 14px;
    color: #ffffff;
    font-size: clamp(32px, 3.6vw, 52px);
    line-height: 0.98;
    letter-spacing: -0.06em;
  }

  .login-copy p {
    margin: 0 0 22px;
    color: #aebbe1;
    font-size: 17px;
    line-height: 1.7;
  }

  .login-google-btn {
    width: 100%;
    min-height: 56px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 12px;
    border-radius: 18px;
    border: 1px solid rgba(255,255,255,0.1);
    color: #ffffff;
    background: linear-gradient(135deg, #2563eb, #7c3aed, #db2777);
    box-shadow: 0 22px 42px rgba(91, 33, 182, 0.34);
    font-weight: 950;
    cursor: pointer;
  }

  .login-google-btn svg {
    width: 22px; height: 22px;
    padding: 3px;
    border-radius: 999px;
    background: #ffffff;
  }

  .login-copy small {
    display: block;
    margin-top: 14px;
    color: #8ea0c9;
    text-align: center;
  }

  .login-warning {
    margin: 0 0 16px;
    padding: 12px 14px;
    border-radius: 16px;
    color: #fecaca;
    background: rgba(239, 68, 68, 0.12);
    border: 1px solid rgba(239, 68, 68, 0.2);
    font-size: 15px;
    line-height: 1.5;
  }

  @keyframes launchGearSpin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
  @keyframes launchGearSpinReverse { from { transform: rotate(0deg); } to { transform: rotate(-360deg); } }
  @keyframes launchGearGlowPulse { 0%, 100% { opacity: 0.72; transform: scale(0.96); } 50% { opacity: 1; transform: scale(1.04); } }
  @keyframes launchGearOrbitTilt { 0%, 100% { transform: rotate(-10deg) scale(0.98); opacity: 0.58; } 50% { transform: rotate(9deg) scale(1.02); opacity: 0.92; } }
  @keyframes launchGearOrbitTiltReverse { 0%, 100% { transform: rotate(16deg) scale(1.02); opacity: 0.58; } 50% { transform: rotate(-11deg) scale(0.98); opacity: 0.88; } }

  @keyframes progressSweep {
    0% { transform: translateX(-120%); }
    55% { transform: translateX(92%); }
    100% { transform: translateX(220%); }
  }

  @keyframes orbitFloatA {
    0%, 100% { transform: rotate(-24deg) scale(1); opacity: 0.72; }
    50% { transform: rotate(-14deg) scale(1.05); opacity: 1; }
  }

  @keyframes orbitFloatB {
    0%, 100% { transform: rotate(28deg) scale(1); opacity: 0.72; }
    50% { transform: rotate(42deg) scale(1.05); opacity: 1; }
  }

  :root {
    color-scheme: dark;
  }

  * {
    box-sizing: border-box;
  }

  html,
  body {
    margin: 0;
    min-height: 100%;
    font-family: Inter, ui-sans-serif, system-ui, -apple-system,
      BlinkMacSystemFont, "Segoe UI", sans-serif;
    background:
      radial-gradient(circle at top left, rgba(91, 33, 182, 0.2), transparent 26%),
      radial-gradient(circle at 85% 12%, rgba(37, 99, 235, 0.18), transparent 24%),
      radial-gradient(circle at 70% 28%, rgba(217, 70, 239, 0.12), transparent 18%),
      linear-gradient(180deg, #030611 0%, #050918 42%, #02040b 100%);
    color: #f8fbff;
  }

  html[data-theme="light"],
  html[data-theme="light"] body {
    background:
      radial-gradient(circle at top left, rgba(219,234,254,0.8), transparent 30%),
      radial-gradient(circle at 85% 12%, rgba(196,181,253,0.4), transparent 28%),
      #f0f4f8;
    color: #0f172a;
  }

  a {
    color: inherit;
  }

  /* ── App shell ──────────────────────────────────────────── */

  .app-shell {
    position: relative;
    min-height: 100vh;
  }

  .app-bg {
    pointer-events: none;
    position: fixed;
    inset: 0;
    overflow: hidden;
  }

  html[data-theme="light"] .app-bg {
    display: none;
  }

  .bg-orb {
    position: absolute;
    border-radius: 999px;
    filter: blur(90px);
    opacity: 0.75;
  }

  .orb-one {
    top: -120px; left: -100px;
    height: 340px; width: 340px;
    background: rgba(139, 92, 246, 0.18);
  }

  .orb-two {
    top: 70px; right: -60px;
    height: 300px; width: 300px;
    background: rgba(59, 130, 246, 0.16);
  }

  .orb-three {
    bottom: -80px; left: 22%;
    height: 320px; width: 320px;
    background: rgba(217, 70, 239, 0.12);
  }

  .bg-grid {
    position: absolute;
    inset: 0;
    background-image:
      linear-gradient(rgba(255, 255, 255, 0.025) 1px, transparent 1px),
      linear-gradient(90deg, rgba(255, 255, 255, 0.025) 1px, transparent 1px);
    background-size: 72px 72px;
    mask-image: linear-gradient(180deg, rgba(255, 255, 255, 0.2), rgba(255, 255, 255, 0));
    opacity: 0.2;
  }

  .bg-vignette {
    position: absolute;
    inset: 0;
    background: radial-gradient(circle at center, transparent 40%, rgba(2, 6, 23, 0.28) 78%, rgba(2, 6, 23, 0.62) 100%);
  }

  .shell-frame {
    position: relative;
    z-index: 1;
    display: grid;
    grid-template-columns: 272px minmax(0, 1fr);
    min-height: 100vh;
    align-items: start;
  }

  /* ── Sidebar ──────────────────────────────────────────── */

  .sidebar {
    position: sticky;
    top: 0;
    height: 100vh;
    overflow-y: auto;
    display: flex;
    flex-direction: column;
    gap: 26px;
    padding: 22px 16px 18px;
    border-right: 1px solid rgba(255, 255, 255, 0.08);
    background: linear-gradient(180deg, rgba(8, 14, 32, 0.92) 0%, rgba(5, 10, 24, 0.88) 100%);
    backdrop-filter: blur(22px);
    box-shadow: inset -1px 0 0 rgba(255, 255, 255, 0.03), 20px 0 80px rgba(2, 6, 23, 0.25);
  }

  html[data-theme="light"] .sidebar {
    background: rgba(255,255,255,0.96);
    border-right-color: rgba(0,0,0,0.1);
    box-shadow: 2px 0 20px rgba(0,0,0,0.06);
  }

  .mobile-sidebar {
    display: none;
  }

  /* ── Brand ──────────────────────────────────────────── */

  .brand-wrap {
    display: grid;
    gap: 18px;
  }

  .brand-badge {
    width: fit-content;
    max-width: 100%;
    border: 1px solid rgba(139, 92, 246, 0.28);
    background: linear-gradient(135deg, rgba(91, 33, 182, 0.26), rgba(30, 41, 59, 0.32));
    color: #e9ddff;
    padding: 9px 14px;
    border-radius: 999px;
    font-size: 13px;
    font-weight: 850;
    letter-spacing: 0.12em;
  }

  html[data-theme="light"] .brand-badge {
    background: rgba(139,92,246,0.1);
    border-color: rgba(139,92,246,0.2);
    color: #6d28d9;
  }

  .brand-block {
    display: flex;
    align-items: center;
    gap: 13px;
  }

  .brand-mark {
    position: relative;
    display: grid;
    place-items: center;
    width: 58px;
    height: 58px;
    flex: 0 0 auto;
    border-radius: 22px;
    overflow: hidden;
    background:
      radial-gradient(circle at 28% 22%, rgba(255,255,255,0.22), transparent 22%),
      linear-gradient(145deg, rgba(5, 12, 31, 0.96), rgba(15, 23, 42, 0.92));
    border: 1px solid rgba(125, 211, 252, 0.18);
    box-shadow:
      0 20px 44px rgba(18, 31, 67, 0.34),
      inset 0 1px 0 rgba(255, 255, 255, 0.1),
      inset 0 0 42px rgba(45, 212, 191, 0.06);
  }

  .brand-mark-halo {
    position: absolute;
    inset: 8px;
    border-radius: 18px;
    background: radial-gradient(circle at center, rgba(34, 211, 238, 0.1), rgba(139, 92, 246, 0.08), transparent 70%);
    filter: blur(6px);
  }

  .brand-orbit,
  .brand-node {
    position: absolute;
    pointer-events: none;
  }

  .brand-orbit {
    border: 1px solid rgba(191, 219, 254, 0.28);
    border-radius: 999px;
    transform: rotate(-24deg);
  }

  .orbit-one { width: 48px; height: 23px; }
  .orbit-two { width: 23px; height: 48px; transform: rotate(28deg); }

  .brand-node {
    width: 6px; height: 6px;
    border-radius: 999px;
    background: #cffafe;
    box-shadow: 0 0 14px rgba(34, 211, 238, 0.8);
  }

  .node-one { top: 12px; right: 14px; }
  .node-two { left: 13px; bottom: 15px; }
  .node-three {
    right: 13px; bottom: 13px;
    background: #f0abfc;
    box-shadow: 0 0 14px rgba(217, 70, 239, 0.75);
  }

  .brand-mark-core {
    position: relative;
    z-index: 1;
    width: 34px; height: 34px;
    display: grid;
    place-items: center;
    filter: drop-shadow(0 0 18px rgba(139, 92, 246, 0.4));
  }

  .brand-mark-core svg {
    width: 34px; height: 34px;
    display: block;
  }

  .brand-title {
    margin: 0;
    max-width: 165px;
    font-size: 19px;
    line-height: 1.12;
    letter-spacing: -0.045em;
    font-weight: 900;
    color: #ffffff;
  }

  html[data-theme="light"] .brand-title {
    color: #0f172a;
  }

  .brand-subtitle {
    margin: 8px 0 0;
    max-width: 170px;
    font-size: 15px;
    line-height: 1.45;
    color: #9caed3;
  }

  html[data-theme="light"] .brand-subtitle {
    color: #64748b;
  }

  /* ── Nav ──────────────────────────────────────────── */

  .nav {
    display: grid;
    gap: 12px;
  }

  .nav-section-label {
    padding: 0 6px;
    font-size: 14px;
    font-weight: 900;
    letter-spacing: 0.14em;
    color: #8296c4;
  }

  html[data-theme="light"] .nav-section-label {
    color: #64748b;
  }

  .nav-list {
    display: grid;
    gap: 10px;
  }

  .nav-link {
    position: relative;
    display: grid;
    grid-template-columns: 44px minmax(0, 1fr) auto;
    align-items: center;
    gap: 12px;
    min-height: 56px;
    padding: 0 16px;
    border-radius: 18px;
    text-decoration: none;
    color: #dce7ff;
    border: 1px solid rgba(255, 255, 255, 0.06);
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.04), rgba(255, 255, 255, 0.02));
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04), 0 10px 24px rgba(2, 6, 23, 0.18);
    font-size: 17px;
    font-weight: 800;
    transition: transform 0.18s ease, border-color 0.18s ease, background 0.18s ease;
  }

  html[data-theme="light"] .nav-link {
    color: #1e293b;
    border-color: rgba(0,0,0,0.07);
    background: rgba(255,255,255,0.7);
    box-shadow: 0 2px 8px rgba(0,0,0,0.06);
  }

  .nav-link:hover,
  .nav-link.active {
    transform: translateY(-1px);
    border-color: rgba(139, 92, 246, 0.28);
    background: linear-gradient(180deg, rgba(91, 33, 182, 0.18), rgba(255, 255, 255, 0.03));
  }

  html[data-theme="light"] .nav-link:hover,
  html[data-theme="light"] .nav-link.active {
    border-color: rgba(139,92,246,0.3);
    background: rgba(237,233,254,0.8);
    color: #4c1d95;
  }

  .nav-link-icon {
    width: 36px; height: 36px;
    display: grid;
    place-items: center;
    border-radius: 14px;
    background: linear-gradient(180deg, rgba(255,255,255,0.05), rgba(255,255,255,0.02));
    transition: transform 0.18s ease, background 0.18s ease;
  }

  .nav-link:hover .nav-link-icon,
  .nav-link.active .nav-link-icon {
    transform: translateY(-1px);
    background: linear-gradient(180deg, rgba(34, 211, 238, 0.1), rgba(139, 92, 246, 0.08));
  }

  .nav-link em {
    color: #fbbf24;
    font-size: 12px;
    font-style: normal;
    font-weight: 850;
  }

  /* ── Admin subnav ──────────────────────────────────────────── */

  .admin-subnav {
    position: relative;
    margin-top: 8px;
    padding: 12px 10px 14px 14px;
    border-radius: 20px;
    border: 1px solid rgba(125, 211, 252, 0.10);
    background:
      radial-gradient(circle at 14% 8%, rgba(34, 211, 238, 0.09), transparent 32%),
      radial-gradient(circle at 88% 16%, rgba(139, 92, 246, 0.11), transparent 34%),
      linear-gradient(180deg, rgba(15, 23, 42, 0.62), rgba(8, 13, 30, 0.42));
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.05), 0 18px 38px rgba(2, 6, 23, 0.2);
  }

  html[data-theme="light"] .admin-subnav {
    background: rgba(248,250,252,0.9);
    border-color: rgba(0,0,0,0.08);
    box-shadow: 0 4px 14px rgba(0,0,0,0.06);
  }

  .admin-subnav::before {
    content: "";
    position: absolute;
    left: 18px; top: 18px; bottom: 18px;
    width: 1px;
    background: linear-gradient(180deg, rgba(34, 211, 238, 0.28), rgba(139, 92, 246, 0.16), rgba(236, 72, 153, 0.08));
    opacity: 0.75;
  }

  html[data-theme="light"] .admin-subnav::before {
    background: linear-gradient(180deg, rgba(99,102,241,0.3), rgba(139,92,246,0.15));
    opacity: 0.5;
  }

  .admin-subnav-group {
    position: relative;
    display: grid;
    gap: 7px;
    padding-left: 8px;
  }

  .admin-subnav-group + .admin-subnav-group {
    margin-top: 13px;
    padding-top: 13px;
    border-top: 1px solid rgba(255, 255, 255, 0.055);
  }

  html[data-theme="light"] .admin-subnav-group + .admin-subnav-group {
    border-top-color: rgba(0,0,0,0.07);
  }

  .admin-subnav-label {
    display: inline-flex;
    align-items: center;
    width: fit-content;
    min-height: 20px;
    padding: 4px 9px;
    border-radius: 999px;
    border: 1px solid rgba(148, 163, 184, 0.13);
    background: rgba(15, 23, 42, 0.52);
    color: #8fa7dc;
    font-size: 10px;
    font-weight: 950;
    letter-spacing: 0.14em;
    text-transform: uppercase;
  }

  html[data-theme="light"] .admin-subnav-label {
    background: rgba(241,245,249,0.9);
    color: #64748b;
    border-color: rgba(0,0,0,0.1);
  }

  .admin-subnav-link {
    position: relative;
    display: grid;
    grid-template-columns: 30px minmax(0, 1fr);
    align-items: center;
    gap: 9px;
    min-height: 43px;
    padding: 7px 12px 7px 7px;
    border-radius: 15px;
    text-decoration: none;
    color: #c7d5f6;
    border: 1px solid rgba(255, 255, 255, 0.055);
    background: linear-gradient(180deg, rgba(255, 255, 255, 0.035), rgba(255, 255, 255, 0.016));
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.035);
    transition: transform 0.16s ease, border-color 0.16s ease, background 0.16s ease, box-shadow 0.16s ease, color 0.16s ease;
  }

  html[data-theme="light"] .admin-subnav-link {
    color: #374151;
    border-color: rgba(0,0,0,0.07);
    background: rgba(255,255,255,0.8);
  }

  .admin-subnav-link::after {
    content: "";
    position: absolute;
    right: 10px; top: 50%;
    width: 6px; height: 6px;
    border-top: 1.5px solid currentColor;
    border-right: 1.5px solid currentColor;
    transform: translateY(-50%) rotate(45deg);
    opacity: 0;
    transition: opacity 0.16s ease, right 0.16s ease;
  }

  .admin-subnav-link span:not(.nav-link-icon) {
    min-width: 0;
    overflow: visible;
    text-overflow: unset;
    white-space: normal;
    overflow-wrap: break-word;
    word-break: keep-all;
    hyphens: none;
    padding-right: 0;
    font-size: 13px;
    line-height: 1.25;
    font-weight: 900;
    letter-spacing: -0.02em;
  }

  .admin-subnav-link .nav-link-icon {
    width: 30px; height: 30px;
    border-radius: 12px;
    background: linear-gradient(180deg, rgba(15, 23, 42, 0.92), rgba(11, 18, 35, 0.7));
    border: 1px solid rgba(148, 163, 184, 0.1);
  }

  html[data-theme="light"] .admin-subnav-link .nav-link-icon {
    background: rgba(241,245,249,0.9);
    border-color: rgba(0,0,0,0.08);
  }

  .admin-subnav-link:hover {
    transform: translateX(3px);
    color: #ffffff;
    border-color: rgba(34, 211, 238, 0.22);
    background: linear-gradient(135deg, rgba(14, 116, 144, 0.18), rgba(91, 33, 182, 0.14)), rgba(15, 23, 42, 0.76);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06), 0 12px 24px rgba(2, 6, 23, 0.24);
  }

  html[data-theme="light"] .admin-subnav-link:hover {
    color: #4c1d95;
    border-color: rgba(139,92,246,0.3);
    background: rgba(237,233,254,0.8);
    box-shadow: 0 4px 14px rgba(139,92,246,0.1);
  }

  .admin-subnav-link:hover::after,
  .admin-subnav-link.active::after {
    opacity: 0.72;
    right: 8px;
  }

  .admin-subnav-link.active {
    color: #ffffff;
    border-color: rgba(34, 211, 238, 0.32);
    background:
      radial-gradient(circle at 16% 18%, rgba(34, 211, 238, 0.2), transparent 44%),
      linear-gradient(135deg, rgba(21, 94, 117, 0.33), rgba(88, 28, 135, 0.25));
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.08), 0 14px 34px rgba(8, 47, 73, 0.24), 0 0 0 1px rgba(34, 211, 238, 0.08);
  }

  html[data-theme="light"] .admin-subnav-link.active {
    color: #4c1d95;
    border-color: rgba(139,92,246,0.4);
    background: rgba(237,233,254,0.95);
    box-shadow: 0 4px 18px rgba(139,92,246,0.15);
  }

  .admin-subnav-link:hover .nav-link-icon,
  .admin-subnav-link.active .nav-link-icon {
    transform: translateY(-1px);
    background: linear-gradient(180deg, rgba(34, 211, 238, 0.13), rgba(139, 92, 246, 0.1));
    border-color: rgba(34, 211, 238, 0.16);
  }

  .locked-nav {
    opacity: 0.72;
  }

  /* ── Sidebar footer ──────────────────────────────────────────── */

  .sidebar-mini {
    margin-top: auto;
    border-radius: 20px;
    border: 1px solid rgba(255,255,255,0.08);
    background: rgba(255,255,255,0.035);
    padding: 14px;
  }

  html[data-theme="light"] .sidebar-mini {
    background: rgba(248,250,252,0.9);
    border-color: rgba(0,0,0,0.08);
  }

  .sidebar-mini span {
    display: block;
    color: #7f92bc;
    font-size: 13px;
    font-weight: 850;
    letter-spacing: 0.12em;
    margin-bottom: 8px;
  }

  html[data-theme="light"] .sidebar-mini span {
    color: #64748b;
  }

  .sidebar-mini strong {
    color: #ffffff;
    font-size: 17px;
  }

  html[data-theme="light"] .sidebar-mini strong {
    color: #0f172a;
  }

  /* ── Content shell ──────────────────────────────────────────── */

  .content-shell {
    min-width: 0;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    padding: 14px 18px 24px;
  }

  /* ── Topbar ──────────────────────────────────────────── */

  .topbar {
    position: relative;
    z-index: 500;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 16px;
    min-height: 76px;
    padding: 16px 20px;
    margin-bottom: 18px;
    border: 1px solid rgba(255, 255, 255, 0.08);
    border-radius: 24px;
    background:
      radial-gradient(circle at top right, rgba(139, 92, 246, 0.1), transparent 34%),
      linear-gradient(180deg, rgba(11, 18, 39, 0.94), rgba(7, 12, 28, 0.9));
    backdrop-filter: blur(18px);
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.04), 0 18px 60px rgba(2, 6, 23, 0.18);
  }

  html[data-theme="light"] .topbar {
    background: rgba(255,255,255,0.92);
    border-color: rgba(0,0,0,0.08);
    box-shadow: 0 4px 24px rgba(0,0,0,0.07);
    backdrop-filter: blur(12px);
  }

  .hamburger-btn {
    display: none;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    border: 1px solid rgba(255,255,255,0.1);
    border-radius: 14px;
    background: rgba(255,255,255,0.06);
    color: #ffffff;
    cursor: pointer;
    flex-shrink: 0;
    transition: background 0.18s ease;
  }

  html[data-theme="light"] .hamburger-btn {
    border-color: rgba(0,0,0,0.1);
    background: rgba(0,0,0,0.04);
    color: #1e293b;
  }

  .hamburger-btn:hover {
    background: rgba(255,255,255,0.12);
  }

  html[data-theme="light"] .hamburger-btn:hover {
    background: rgba(0,0,0,0.08);
  }

  .topbar-titles {
    flex: 1;
    min-width: 0;
  }

  .topbar-kicker {
    font-size: 13px;
    font-weight: 850;
    letter-spacing: 0.12em;
    color: #7e92bd;
  }

  html[data-theme="light"] .topbar-kicker {
    color: #64748b;
  }

  .topbar-title {
    margin-top: 7px;
    font-size: 23px;
    line-height: 1.1;
    letter-spacing: -0.04em;
    font-weight: 900;
    color: #ffffff;
    max-width: min(980px, 64vw);
    white-space: normal;
    line-height: 1.15;
  }

  html[data-theme="light"] .topbar-title {
    color: #0f172a;
  }

  .topbar-actions {
    display: flex;
    align-items: center;
    gap: 10px;
    flex-shrink: 0;
  }

  /* ── Theme toggle ──────────────────────────────────────────── */

  .theme-toggle-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 42px;
    height: 42px;
    border-radius: 14px;
    border: 1px solid rgba(255,255,255,0.1);
    background: rgba(255,255,255,0.06);
    color: #94a3b8;
    cursor: pointer;
    transition: background 0.2s ease, color 0.2s ease, border-color 0.2s ease;
    flex-shrink: 0;
  }

  .theme-toggle-btn:hover {
    background: rgba(255,255,255,0.12);
    color: #22d3ee;
    border-color: rgba(34,211,238,0.3);
  }

  .notification-wrap { position: relative; }
  .notification-button { position: relative; width: 40px; height: 40px; display: inline-flex; align-items: center; justify-content: center; border-radius: 12px; border: 1px solid var(--border); background: transparent; color: var(--text); cursor: pointer; }
  .notification-button:hover { background: var(--hover); }
  .notification-button svg { width: 20px; height: 20px; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
  .notification-button > span { position: absolute; top: -5px; right: -6px; min-width: 19px; height: 19px; padding: 0 5px; display: inline-flex; align-items: center; justify-content: center; border-radius: 999px; background: var(--danger); color: white; border: 2px solid var(--card); font-size: 10px; font-weight: 900; }
  .notification-panel { position: absolute; top: calc(100% + 10px); right: 0; z-index: 1000; width: min(390px, calc(100vw - 24px)); overflow: hidden; border: 1px solid var(--border); border-radius: 18px; background: var(--card); box-shadow: 0 24px 70px rgba(0,0,0,.35); }
  .notification-panel-head { min-height: 66px; padding: 14px 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; border-bottom: 1px solid var(--border); }
  .notification-panel-head strong,.notification-panel-head small { display: block; }
  .notification-panel-head strong { color: var(--text); font-size: 16px; }
  .notification-panel-head small { margin-top: 3px; color: var(--muted); font-size: 12px; }
  .notification-panel-head button { border: 0; background: transparent; color: var(--brand-hover); font-size: 12px; font-weight: 800; cursor: pointer; }
  .notification-list { max-height: min(520px, 68vh); overflow: auto; }
  .notification-item { width: 100%; display: grid; grid-template-columns: 9px minmax(0,1fr); gap: 10px; padding: 14px 16px; text-align: left; border: 0; border-bottom: 1px solid var(--border); background: transparent; cursor: pointer; }
  .notification-item:hover { background: var(--hover); }
  .notification-item.unread { background: var(--brand-soft); }
  .notification-item > i { width: 8px; height: 8px; margin-top: 5px; border-radius: 50%; background: var(--info); }
  .notification-item.success > i { background: var(--success); }.notification-item.warning > i { background: var(--warning); }.notification-item.read > i { background: var(--subtle); opacity: .5; }
  .notification-item span,.notification-item strong,.notification-item small,.notification-item em { display: block; min-width: 0; }
  .notification-item strong { color: var(--text); font-size: 13px; }
  .notification-item small { margin-top: 4px; color: var(--muted); font-size: 12px; line-height: 1.45; }
  .notification-item em { margin-top: 7px; color: var(--subtle); font-size: 11px; font-style: normal; }
  .notification-empty { padding: 34px 18px; text-align: center; color: var(--muted); font-size: 13px; }

  html[data-theme="light"] .theme-toggle-btn {
    border-color: rgba(0,0,0,0.1);
    background: rgba(0,0,0,0.04);
    color: #64748b;
  }

  html[data-theme="light"] .theme-toggle-btn:hover {
    background: rgba(99,102,241,0.1);
    color: #6366f1;
    border-color: rgba(99,102,241,0.3);
  }

  /* ── Profile ──────────────────────────────────────────── */

  .profile-wrap {
    position: relative;
    flex: 0 0 auto;
  }

  .profile-button,
  .signin-btn,
  .signout-btn,
  .locked-link {
    border: 0;
    cursor: pointer;
    text-decoration: none;
    font: inherit;
  }

  .profile-button {
    min-width: 240px;
    min-height: 52px;
    display: grid;
    grid-template-columns: 38px minmax(0, 1fr) auto;
    align-items: center;
    gap: 11px;
    padding: 7px 12px 7px 7px;
    border-radius: 18px;
    color: #ffffff;
    border: 1px solid rgba(255,255,255,0.08);
    background: linear-gradient(135deg, rgba(59,130,246,0.14), rgba(139,92,246,0.16), rgba(236,72,153,0.08));
    transition: border-color 0.18s ease, background 0.18s ease;
  }

  html[data-theme="light"] .profile-button {
    color: #0f172a;
    border-color: rgba(0,0,0,0.1);
    background: rgba(248,250,252,0.9);
  }

  .profile-button:hover {
    border-color: rgba(139,92,246,0.3);
  }

  .profile-avatar {
    width: 38px; height: 38px;
    display: grid;
    place-items: center;
    overflow: hidden;
    border-radius: 15px;
    color: #ffffff;
    font-size: 15px;
    font-weight: 900;
    background: linear-gradient(135deg, #2563eb, #7c3aed, #db2777);
    box-shadow: 0 0 24px rgba(139,92,246,0.42);
    flex-shrink: 0;
  }

  .profile-avatar-image {
    width: 100%; height: 100%;
    object-fit: cover;
    display: block;
  }

  .profile-avatar.large {
    width: 48px; height: 48px;
    border-radius: 17px;
  }

  .profile-copy {
    min-width: 0;
    text-align: left;
  }

  .profile-copy strong,
  .profile-copy small {
    display: block;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .profile-copy strong {
    font-size: 16px;
  }

  .profile-copy small {
    margin-top: 3px;
    color: #a9b4d0;
    font-size: 14px;
  }

  html[data-theme="light"] .profile-copy small {
    color: #64748b;
  }

  .profile-chevron {
    color: #8ea0d6;
    font-size: 11px;
    font-weight: 900;
  }

  html[data-theme="light"] .profile-chevron {
    color: #94a3b8;
  }

  .profile-menu {
    position: absolute;
    right: 0;
    top: calc(100% + 10px);
    z-index: 1000;
    width: min(380px, 92vw);
    padding: 16px;
    border-radius: 24px;
    border: 1px solid rgba(255,255,255,0.1);
    background: rgba(9, 14, 30, 0.98);
    box-shadow: 0 24px 80px rgba(0,0,0,0.5);
  }

  html[data-theme="light"] .profile-menu {
    background: rgba(255,255,255,0.98);
    border-color: rgba(0,0,0,0.1);
    box-shadow: 0 14px 50px rgba(0,0,0,0.15);
  }

  .profile-menu-head {
    display: flex;
    align-items: center;
    gap: 12px;
    margin-bottom: 14px;
  }

  .profile-menu-head strong,
  .profile-menu-head small {
    display: block;
  }

  .profile-menu-head small {
    margin-top: 4px;
    color: #9caed3;
  }

  html[data-theme="light"] .profile-menu-head small {
    color: #64748b;
  }

  .profile-detail-grid {
    display: grid;
    grid-template-columns: repeat(2, minmax(0, 1fr));
    gap: 10px;
    margin-bottom: 12px;
  }

  .profile-detail-grid div {
    padding: 12px;
    border-radius: 16px;
    background: rgba(255,255,255,0.04);
    border: 1px solid rgba(255,255,255,0.07);
  }

  html[data-theme="light"] .profile-detail-grid div {
    background: rgba(248,250,252,0.9);
    border-color: rgba(0,0,0,0.08);
  }

  .profile-detail-grid span {
    display: block;
    color: #8ea0d6;
    font-size: 13px;
    font-weight: 850;
    margin-bottom: 6px;
  }

  html[data-theme="light"] .profile-detail-grid span {
    color: #64748b;
  }

  .profile-detail-grid strong {
    color: #ffffff;
    font-size: 15px;
  }

  html[data-theme="light"] .profile-detail-grid strong {
    color: #0f172a;
  }

  .profile-note,
  .profile-warning {
    margin: 0 0 12px;
    color: #a9b4d0;
    font-size: 15px;
    line-height: 1.6;
  }

  html[data-theme="light"] .profile-note {
    color: #64748b;
  }

  .profile-warning {
    color: #fca5a5;
  }

  .signin-btn,
  .signout-btn,
  .locked-link {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 42px;
    padding: 0 16px;
    border-radius: 14px;
    color: #ffffff;
    font-size: 15px;
    font-weight: 850;
    background: linear-gradient(135deg, #2563eb, #7c3aed, #db2777);
    box-shadow: 0 14px 30px rgba(91,33,182,0.32);
  }

  .signin-btn.large,
  .locked-link {
    min-height: 48px;
    padding: 0 18px;
  }

  .signout-btn {
    width: 100%;
    background: rgba(244,63,94,0.12);
    border: 1px solid rgba(244,63,94,0.24);
    box-shadow: none;
    color: #f87171;
  }

  html[data-theme="light"] .signout-btn {
    color: #dc2626;
  }

  .profile-loading {
    min-height: 44px;
    display: inline-flex;
    align-items: center;
    padding: 0 14px;
    border-radius: 999px;
    color: #cbd5e1;
    border: 1px solid rgba(255,255,255,0.08);
    background: rgba(255,255,255,0.035);
    font-size: 15px;
    font-weight: 800;
  }

  html[data-theme="light"] .profile-loading {
    color: #64748b;
    border-color: rgba(0,0,0,0.1);
    background: rgba(248,250,252,0.9);
  }

  /* ── Page content ──────────────────────────────────────────── */

  .page-content {
    position: relative;
    min-width: 0;
    padding-top: 16px;
  }

  .locked-content {
    min-height: calc(100vh - 100px);
  }

  .blurred-page {
    filter: blur(8px);
    opacity: 0.32;
    pointer-events: none;
    user-select: none;
  }

  .locked-overlay {
    position: absolute;
    inset: 16px 0 0;
    z-index: 50;
    display: grid;
    place-items: start center;
    padding-top: 80px;
  }

  .locked-card {
    position: relative;
    overflow: hidden;
    width: min(620px, 92%);
    padding: 34px;
    border-radius: 30px;
    text-align: center;
    border: 1px solid rgba(255,255,255,0.1);
    background: linear-gradient(180deg, rgba(15,22,43,0.96), rgba(7,10,24,0.98));
    box-shadow: 0 30px 90px rgba(0,0,0,0.55);
  }

  html[data-theme="light"] .locked-card {
    background: rgba(255,255,255,0.97);
    border-color: rgba(0,0,0,0.1);
    box-shadow: 0 20px 60px rgba(0,0,0,0.12);
  }

  .locked-orb {
    position: absolute;
    inset: -120px -100px auto auto;
    width: 300px; height: 300px;
    border-radius: 999px;
    background: rgba(168,85,247,0.2);
    filter: blur(40px);
  }

  .locked-card span,
  .locked-card h2,
  .locked-card p,
  .locked-card a,
  .locked-card button {
    position: relative;
    z-index: 1;
  }

  .locked-card span {
    color: #9fb2ee;
    font-size: 14px;
    font-weight: 850;
    letter-spacing: 0.14em;
  }

  html[data-theme="light"] .locked-card span {
    color: #6366f1;
  }

  .locked-card h2 {
    margin: 12px 0 10px;
    color: #ffffff;
    font-size: 38px;
    letter-spacing: -0.05em;
  }

  html[data-theme="light"] .locked-card h2 {
    color: #0f172a;
  }

  .locked-card p {
    margin: 0 auto 22px;
    max-width: 480px;
    color: #a9b4d0;
    line-height: 1.7;
  }

  html[data-theme="light"] .locked-card p {
    color: #475569;
  }

  /* ── Mobile nav overlay ──────────────────────────────────────────── */

  .mobile-nav-overlay {
    display: none;
    position: fixed;
    inset: 0;
    z-index: 998;
    background: rgba(0,0,0,0.55);
    backdrop-filter: blur(3px);
  }

  /* ── Responsive ──────────────────────────────────────────── */

  @media (max-width: 1100px) {
    .login-card {
      grid-template-columns: 1fr;
      min-height: auto;
    }

    .login-brand {
      align-items: flex-start;
      flex-direction: column;
    }

    .shell-frame {
      grid-template-columns: 1fr;
    }

    /* Hide desktop sidebar on tablet/mobile */
    .desktop-sidebar {
      display: none !important;
    }

    /* Show hamburger button */
    .hamburger-btn {
      display: flex;
    }

    /* Mobile sidebar as fixed overlay */
    .mobile-sidebar {
      display: flex;
      position: fixed;
      top: 0;
      left: 0;
      height: 100vh;
      width: 280px;
      z-index: 999;
      transform: translateX(-100%);
      transition: transform 0.28s cubic-bezier(0.4, 0, 0.2, 1);
      border-right: 1px solid rgba(255,255,255,0.1);
      overflow-y: auto;
    }

    html[data-theme="light"] .mobile-sidebar {
      border-right-color: rgba(0,0,0,0.1);
    }

    .mobile-sidebar-open {
      transform: translateX(0);
    }

    .mobile-nav-overlay {
      display: block;
    }

    .mobile-nav-overlay:not([style]) {
      display: none;
    }

    .content-shell {
      padding-top: 14px;
    }

    .topbar-title {
      font-size: 18px;
      max-width: 100%;
    }
  }

  @media (max-width: 760px) {
    .auth-stage {
      padding: 14px;
    }

    .login-card,
    .launch-card {
      padding: 20px;
      border-radius: 26px;
    }

    .login-brand,
    .login-copy {
      padding: 20px;
      border-radius: 22px;
    }

    .login-brand h1 {
      font-size: 44px;
    }

    .content-shell {
      padding: 10px 12px 20px;
    }

    .topbar {
      padding: 12px 14px;
      gap: 10px;
      min-height: 64px;
    }

    .topbar-kicker {
      display: none;
    }

    .topbar-title {
      font-size: 16px;
      margin-top: 0;
      line-height: 1.3;
    }

    .profile-button {
      min-width: 0;
      padding: 6px 8px 6px 6px;
      gap: 8px;
    }

    /* Hide name/role on small screens, show only avatar */
    .profile-copy {
      display: none;
    }

    .profile-chevron {
      display: none;
    }

    .locked-card {
      padding: 26px;
    }

    .locked-card h2 {
      font-size: 30px;
    }

    .mobile-sidebar {
      width: 260px;
    }
  }

  @media (max-width: 420px) {
    .topbar-titles {
      display: none;
    }

    .theme-toggle-btn {
      width: 38px;
      height: 38px;
    }
  }
/* Next UI app shell override */
.app-bg, .auth-stage { background: var(--page) !important; color: var(--text) !important; }
.bg-grid, .bg-orb, .bg-vignette, .auth-bg-grid, .login-orb, .brand-mark-halo, .brand-orbit, .brand-node, .platform-logo-halo, .platform-logo-orbit, .platform-logo-node, .launch-gear-glow, .launch-gear, .launch-gear-dot { display: none !important; }
.app-shell { background: var(--page) !important; color: var(--text) !important; }
.shell-frame { min-height: 100vh; background: var(--page) !important; }
.sidebar, .mobile-sidebar { width: 272px !important; background: var(--card) !important; border-right: 1px solid var(--border) !important; box-shadow: none !important; backdrop-filter: none !important; }
.content-shell { background: var(--page) !important; }
.topbar { position: sticky !important; top: 0; z-index: 900 !important; background: color-mix(in srgb, var(--page) 86%, transparent) !important; backdrop-filter: blur(16px); border-bottom: 1px solid var(--border) !important; box-shadow: none !important; }
.topbar-kicker, .brand-badge, .nav-section-label, .admin-subnav-label { color: var(--subtle) !important; text-transform: uppercase; letter-spacing: .16em; font-size: 10.5px !important; font-weight: 800; }
.topbar-title { color: var(--text) !important; font-size: 22px !important; font-weight: 700 !important; }
.brand-wrap { padding: 22px 18px 18px !important; border-bottom: 1px solid var(--border) !important; }
.brand-badge { display:none !important; }
.brand-block { gap: 12px !important; align-items: center !important; }
.brand-title { font-size: 17px !important; line-height: 1.05 !important; color: var(--text) !important; font-weight: 800 !important; }
.brand-subtitle { margin-top: 3px !important; color: var(--muted) !important; font-size: 11px !important; font-weight: 600 !important; }
.brand-mark, .platform-logo { width: 44px !important; height: 44px !important; border-radius: 13px !important; background: linear-gradient(150deg,#635BFF,#4E36F5) !important; border: 1px solid rgba(255,255,255,.16) !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.22) !important; display: grid !important; place-items: center !important; flex: 0 0 auto !important; }
.platform-logo.large { width: 74px !important; height: 74px !important; border-radius: 20px !important; position: relative !important; }
.platform-logo.large::after { content: ""; position: absolute; inset: -8px; border-radius: 26px; border: 1px solid rgba(255,255,255,.18); border-top-color: #fff; animation: nextSpin 1.2s linear infinite; }
@keyframes nextSpin { to { transform: rotate(360deg); } }
.brand-mark-core, .platform-logo-core { width: 24px !important; height: 24px !important; background: transparent !important; box-shadow: none !important; border: 0 !important; }
.brand-mark-core svg path, .platform-logo-core svg path { fill: #fff !important; opacity: 1 !important; }
.nav { padding: 18px 12px !important; }
.nav-list { gap: 6px !important; }
.nav-link { border-radius: 11px !important; min-height: 42px !important; padding: 0 12px !important; color: var(--muted) !important; border: 1px solid transparent !important; background: transparent !important; box-shadow: none !important; transition: background 150ms cubic-bezier(.4,0,.2,1), color 150ms cubic-bezier(.4,0,.2,1), border-color 150ms cubic-bezier(.4,0,.2,1) !important; }
.nav-link:hover { background: var(--hover) !important; color: var(--text) !important; }
.nav-link.active { background: var(--brand-soft) !important; color: var(--text) !important; border-color: rgba(99,91,255,.28) !important; }
.nav-link.active::before { content: ""; width: 7px; height: 7px; border-radius: 999px; background: var(--brand); margin-right: 2px; }
.nav-link-icon { color: currentColor !important; opacity: .9 !important; }
.admin-subnav { margin: 10px 0 0 6px !important; padding: 8px 0 0 8px !important; border-left: 1px solid var(--border) !important; }
.admin-subnav-group { margin: 10px 0 !important; }
.admin-subnav a { border-radius: 10px !important; color: var(--muted) !important; min-height: 34px !important; background: transparent !important; border: 1px solid transparent !important; }
.admin-subnav a::before { content:none !important; display:none !important; }
.admin-subnav a.active { color: var(--text) !important; background: var(--brand-soft) !important; border-color: rgba(99,91,255,.22) !important; }
.theme-toggle-btn, .hamburger-btn { width: 40px !important; height: 40px !important; border-radius: 12px !important; background: transparent !important; color: var(--text) !important; border: 1px solid var(--border) !important; box-shadow: none !important; }
.theme-toggle-btn:hover, .hamburger-btn:hover { background: var(--hover) !important; }
.profile-menu .signout-btn { display:flex !important; width:100% !important; min-height:48px !important; height:auto !important; padding:11px 18px !important; border-radius:12px !important; background: color-mix(in srgb, var(--danger) 10%, var(--card)) !important; color:var(--danger) !important; -webkit-text-fill-color:var(--danger) !important; border:1px solid color-mix(in srgb, var(--danger) 30%, var(--border)) !important; box-shadow:none !important; white-space:nowrap !important; }
.profile-menu .signout-btn:hover { background:color-mix(in srgb, var(--danger) 16%, var(--card)) !important; }
.profile-button { border: 1px solid var(--border) !important; background: var(--card) !important; border-radius: 999px !important; box-shadow: none !important; color: var(--text) !important; }
.profile-avatar { background: linear-gradient(150deg,#635BFF,#4E36F5) !important; color: #fff !important; border: 0 !important; }
.profile-menu, .locked-card, .launch-card, .login-card { background: var(--card) !important; color: var(--text) !important; border: 1px solid var(--border) !important; box-shadow: none !important; }
.auth-stage { min-height: 100vh; display:grid; place-items:center; background: radial-gradient(circle at 18% 12%, rgba(99,91,255,.28), transparent 34%), #0A0B12 !important; }
.launch-card { border-radius: 26px !important; padding: 42px !important; text-align: center !important; }
.launch-gear-visual { width: 74px !important; height: 74px !important; margin: 0 auto 22px !important; display: grid !important; place-items: center !important; }
.launch-gear-visual::before { content:""; width:74px; height:74px; border-radius:20px; background: linear-gradient(150deg,#635BFF,#4E36F5); box-shadow: inset 0 1px 0 rgba(255,255,255,.22); }
.launch-gear-visual::after { content:""; position:absolute; width:90px; height:90px; border-radius:28px; border:1px solid rgba(255,255,255,.18); border-top-color:#fff; animation: nextSpin 1.2s linear infinite; }
.launch-card h1 { font-family:'Plus Jakarta Sans'; font-weight:800; color:#F6F7F9 !important; }
.launch-card span { color:#9AA4B2 !important; }
.launch-progress { height: 7px !important; border-radius: 999px !important; background: rgba(255,255,255,.09) !important; overflow:hidden; }
.launch-progress i { background: linear-gradient(90deg,#635BFF,#A09BFF,#635BFF) !important; border-radius:999px !important; }
.login-card { width:min(980px, calc(100vw - 32px)); border-radius:26px !important; display:grid !important; grid-template-columns: 1fr 1fr !important; overflow:hidden; padding:0 !important; }
.login-brand { padding:44px !important; min-height: 460px; background: linear-gradient(135deg, rgba(99,91,255,.24), transparent 72%) !important; align-content:center; }
.login-brand p { color:#A09BFF !important; text-transform: uppercase; letter-spacing:.16em; font-size:11px; }
.login-brand h1 { font-family:'Plus Jakarta Sans'; color:#F6F7F9 !important; font-size:36px !important; }
.login-brand span, .login-copy p, .login-copy small { color:#9AA4B2 !important; }
.login-copy { padding:44px !important; background: var(--card) !important; }
.login-copy > span { color: var(--brand-hover) !important; text-transform: uppercase; letter-spacing:.16em; font-size:11px !important; font-weight:800; }
.login-copy h2 { font-family:'Plus Jakarta Sans'; color: var(--text) !important; }
.login-google-btn { background:#fff !important; color:#181B26 !important; border:1px solid #E3E8EF !important; border-radius:12px !important; box-shadow:none !important; width:100% !important; min-height:48px !important; }
.login-warning { background: color-mix(in srgb, var(--danger) 12%, transparent) !important; color: var(--danger) !important; border:1px solid color-mix(in srgb, var(--danger) 25%, transparent) !important; border-radius:14px !important; }
.owner-login-option{margin-top:22px;padding-top:18px;border-top:1px solid var(--border);display:grid;gap:14px}.owner-login-toggle{border:0;background:none;color:var(--brand-hover,#8178ff);font-weight:800;font-size:14px;text-align:left;padding:6px 0;cursor:pointer}.owner-login-form{display:grid;gap:13px}.owner-login-form label{display:grid;gap:7px;font-size:13px;font-weight:700;color:var(--text)}.owner-login-form input{box-sizing:border-box;width:100%;min-height:46px;border:1px solid var(--border);border-radius:11px;background:var(--raised);color:var(--text);font-size:16px;padding:10px 12px}.owner-login-form button{min-height:46px;border:0;border-radius:11px;background:#6258f6;color:white;font-weight:800;font-size:15px;cursor:pointer}.owner-login-form button:disabled{opacity:.55;cursor:not-allowed}.owner-login-form :is(input,button):focus-visible,.owner-login-toggle:focus-visible{outline:2px solid #8076ff;outline-offset:2px}
@media(max-width:900px){ .desktop-sidebar{ display:none !important;} .mobile-sidebar{ position:fixed !important; inset:0 auto 0 0 !important; transform:translateX(-104%); transition:transform 250ms cubic-bezier(.4,0,.2,1); z-index:80; } .mobile-sidebar-open .mobile-sidebar{ transform:translateX(0); } .mobile-nav-overlay{ background:rgba(0,0,0,.45) !important; backdrop-filter: blur(6px); } .login-card{ grid-template-columns:1fr !important;} .login-brand{ min-height:auto; padding:32px !important;} }



/* FINAL CONTRAST: locked permission overlay + shell */
.locked-card {
  background: var(--card) !important;
  color: var(--text) !important;
  border: 1px solid var(--border) !important;
  box-shadow: none !important;
}
.locked-card::before,.locked-card::after,.locked-orb { display: none !important; }
.locked-card span { color: var(--brand-hover) !important; -webkit-text-fill-color: var(--brand-hover) !important; opacity: 1 !important; }
.locked-card h2 { color: var(--text) !important; -webkit-text-fill-color: var(--text) !important; opacity: 1 !important; }
.locked-card p { color: var(--muted) !important; -webkit-text-fill-color: var(--muted) !important; opacity: 1 !important; }
.locked-link { background: var(--brand) !important; color: #fff !important; -webkit-text-fill-color: #fff !important; border: 1px solid var(--brand) !important; box-shadow: inset 0 1px 0 rgba(255,255,255,.2) !important; }
html[data-theme="light"] .locked-card { background: #FFFFFF !important; color: #181B26 !important; border-color: #CBD5E1 !important; }
html[data-theme="light"] .locked-card h2 { color: #111827 !important; -webkit-text-fill-color: #111827 !important; }
html[data-theme="light"] .locked-card p { color: #334155 !important; -webkit-text-fill-color: #334155 !important; }
html[data-theme="light"] .locked-card span { color: #432AD8 !important; -webkit-text-fill-color: #432AD8 !important; }
.nav-link.locked-nav, .admin-subnav-link.locked-nav { opacity: .8 !important; }


/* GLOBAL CONTRAST HARDENING PASS — readable on dark and light */
:where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(h1,h2,h3,h4,strong,b,.title,.section-title,.card-title,.metric-value,.stat-value) {
  color: var(--text) !important;
  -webkit-text-fill-color: var(--text) !important;
  text-shadow: none !important;
}
:where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(p,small,label,.muted,.helper,.subtle,.description,.eyebrow,.mini-label,.section-eyebrow) {
  color: var(--muted) !important;
  -webkit-text-fill-color: var(--muted) !important;
  opacity: 1 !important;
  text-shadow: none !important;
}
:where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(button,a,input,select,textarea) {
  text-shadow: none !important;
}
html[data-theme="light"] :where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(.surface-card,.panel,.card,.stat-card,.kpi-card,.readiness-card,.workflow-step,.snippet-card,.impact-card,.activity-card,.table-panel,.import-panel,.loading-panel,.results-loading-card,.dashboard-loader-card) {
  color: #111827 !important;
}
html[data-theme="light"] :where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(.soft-success,.soft-info,.soft-warning,.soft-danger,.success-card,.notice-card,.warning-card,.danger-card) {
  color: #111827 !important;
}
:where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(.info-tip,.info-tip-mark,.help-icon,.hint-icon,[class*="help"],[class*="info"] > .info-tip) {
  color: var(--info) !important;
  -webkit-text-fill-color: var(--info) !important;
  opacity: 1 !important;
}
html[data-theme="light"] :where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(.info-tip,.info-tip-mark,.help-icon,.hint-icon) {
  background: #EAF2FF !important;
  border-color: #BFD7FF !important;
  color: #185ABC !important;
  -webkit-text-fill-color: #185ABC !important;
}
:where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(.jump-top,.mini-dispute-btn,.dispute-btn,.danger-btn,.secondary-btn,.ghost-btn,.small-btn,.drill-btn) {
  opacity: 1 !important;
  font-weight: 800 !important;
  text-shadow: none !important;
}
html[data-theme="light"] :where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(.jump-top,.secondary-btn,.ghost-btn,.small-btn,.drill-btn) {
  background: #FFFFFF !important;
  color: #181B26 !important;
  -webkit-text-fill-color: #181B26 !important;
  border-color: #CBD5E1 !important;
  box-shadow: none !important;
}
html[data-theme="light"] :where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(.mini-dispute-btn,.dispute-btn,.danger-btn) {
  background: #FFF1F2 !important;
  color: #B42318 !important;
  -webkit-text-fill-color: #B42318 !important;
  border-color: #FDA4AF !important;
  box-shadow: none !important;
}
html[data-theme="dark"] :where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(.mini-dispute-btn,.dispute-btn,.danger-btn) {
  background: rgba(255,90,99,.10) !important;
  color: #FF8A91 !important;
  -webkit-text-fill-color: #FF8A91 !important;
  border-color: rgba(255,90,99,.35) !important;
}
:where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(button:disabled,.disabled,[aria-disabled="true"]) {
  opacity: .78 !important;
}
html[data-theme="light"] :where(.run-page,.dashboard-page,.results-page,.admin-page,.app-shell-root) :is(button:disabled,.disabled,[aria-disabled="true"]) {
  color: #475569 !important;
  -webkit-text-fill-color: #475569 !important;
}

/* ============================================================
   THEME-AWARE AUTH SCREENS (login + loading/launch)
   Fixes white-on-white text in light mode and locks the
   backdrop to the active theme instead of always-dark.
   Purely visual: no markup or logic touched.
   ============================================================ */

/* Backdrop follows the theme (was permanently #0A0B12) */
html[data-theme="dark"] .auth-stage {
  background:
    radial-gradient(circle at 18% 12%, rgba(99,91,255,.28), transparent 34%),
    #0A0B12 !important;
  color: var(--text) !important;
}
html[data-theme="light"] .auth-stage {
  background:
    radial-gradient(circle at 18% 12%, rgba(99,91,255,.12), transparent 42%),
    var(--page) !important;
  color: var(--text) !important;
}

/* Loading / launch card text */
.launch-card h1 {
  color: var(--text) !important;
  -webkit-text-fill-color: var(--text) !important;
}
.launch-card span {
  color: var(--muted) !important;
  -webkit-text-fill-color: var(--muted) !important;
}

/* Login eyebrow labels (were light-blue #93b4ff, invisible on white) */
.login-brand p,
.login-copy span {
  color: var(--text-accent) !important;
  -webkit-text-fill-color: var(--text-accent) !important;
}

/* Login headings (were hard-coded #ffffff) */
.login-brand h1,
.login-copy h2 {
  color: var(--text) !important;
  -webkit-text-fill-color: var(--text) !important;
}

/* Login body copy (were #aebbe1) */
.login-brand span,
.login-copy p {
  color: var(--muted) !important;
  -webkit-text-fill-color: var(--muted) !important;
}
.login-copy small {
  color: var(--subtle) !important;
  -webkit-text-fill-color: var(--subtle) !important;
}

/* Login inner glass panels — theme-aware surfaces */
.login-brand,
.login-copy {
  background: var(--raised) !important;
  border: 1px solid var(--border) !important;
}

/* The Google button has a white surface in both themes. */
.login-google-btn {
  color: #181b26 !important;
  -webkit-text-fill-color: #181b26 !important;
  font-size: 15px !important;
  font-weight: 800 !important;
  letter-spacing: -.01em !important;
  box-shadow: 0 6px 20px rgba(9, 22, 48, .09) !important;
}
.login-google-btn:hover { background: #f8faff !important; border-color: #a7b7d0 !important; }

/* A distinct, calm login surface in the light theme. */
html[data-theme="light"] .auth-stage .login-card {
  background: #f5f7fb !important;
  border: 1px solid #bfcddd !important;
  box-shadow: 0 28px 72px rgba(33, 49, 80, .13) !important;
}
html[data-theme="light"] .auth-stage .login-brand {
  background: linear-gradient(155deg, #e1e8fb 0%, #edf1f8 58%, #e9edf6 100%) !important;
  border: 0 !important;
  border-right: 1px solid #c8d3e4 !important;
  border-radius: 0 !important;
}
html[data-theme="light"] .auth-stage .login-copy {
  background: #f9fbfd !important;
  border: 0 !important;
  border-radius: 0 !important;
}
html[data-theme="light"] .auth-stage .login-google-btn {
  background: #fff !important;
  border: 1px solid #bcc9da !important;
}
html[data-theme="light"] .auth-stage .owner-login-toggle { color: #3d2ab6 !important; -webkit-text-fill-color: #3d2ab6 !important; }
html[data-theme="light"] .auth-stage .owner-login-option { border-top-color: #cbd5e1 !important; }
@media(max-width:900px) { html[data-theme="light"] .auth-stage .login-brand { border-right:0 !important; border-bottom:1px solid #c8d3e4 !important; } }

/* Auth warning banner readable in both modes */
html[data-theme="light"] .login-warning {
  color: #b42318 !important;
  -webkit-text-fill-color: #b42318 !important;
  background: #fff1f2 !important;
  border-color: #fda4af !important;
}
html[data-theme="dark"] .login-warning {
  color: #ffb4b4 !important;
  -webkit-text-fill-color: #ffb4b4 !important;
  background: rgba(239,68,68,.14) !important;
  border-color: rgba(239,68,68,.32) !important;
}

/* Suspense boot fallback picks up theme colors instead of raw defaults */
.app-shell-loading {
  min-height: 100vh;
  display: grid;
  place-items: center;
  background: var(--page);
  color: var(--muted);
  font-family: 'Inter', system-ui, sans-serif;
  font-weight: 700;
}
`;

export default function AppShellClient({ children }) {
  return (
    <Suspense fallback={<div className="app-shell-loading">Loading workspace...</div>}>
      <AppShellClientInner>{children}</AppShellClientInner>
    </Suspense>
  );
}
