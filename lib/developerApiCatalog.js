// Shared, side-effect free catalog for the read-only Developer API.
// Safe to import from both server routes and client components.

export const KEY_PREFIX = "nxd";
export const DEFAULT_EXPIRY_DAYS = 14;
export const MIN_EXPIRY_DAYS = 1;
export const MAX_EXPIRY_DAYS = 90;
export const RATE_LIMIT_PER_MINUTE = 90;

export const DEVELOPER_SCOPES = [
  { key: "health:read", label: "Health", description: "Database connectivity, row counts, latest result time, automatic audit status." },
  { key: "results:read", label: "Results", description: "Stored audit results with filters, plus a single result by id." },
  { key: "dashboard:read", label: "Dashboard", description: "Aggregated dashboard summary of stored results." },
  { key: "engagement:read", label: "Engagement", description: "Per agent engagement summary (opens, events, sessions)." },
  { key: "activity:read", label: "Activity logs", description: "System activity logs and user sessions." },
  { key: "agents:read", label: "Agents and teams", description: "Agent mappings, supervisor teams and members." },
  { key: "disputes:read", label: "Disputes", description: "Verdict disputes and their review status." },
  { key: "snippets:read", label: "Calibration snippets", description: "AI calibration snippets." },
  { key: "prompt:read", label: "Prompt", description: "The active audit prompt (read only)." },
  { key: "automation:read", label: "Automatic audit", description: "Recent automatic audit runs and failures." },
  { key: "roles:read", label: "Roles", description: "Role permission matrix and role grants (email and role only)." },
  { key: "vault:read", label: "API vault labels", description: "Labels and active flags of vault keys. Never values." },
];

export const DEVELOPER_SCOPE_KEYS = DEVELOPER_SCOPES.map((scope) => scope.key);

export const DEVELOPER_ENDPOINTS = [
  { path: "/api/dev", scope: "", description: "Lists endpoints and the scopes this key holds.", params: "" },
  { path: "/api/dev/health", scope: "health:read", description: "Database check, counts, latest result, automatic audit status.", params: "" },
  { path: "/api/dev/results", scope: "results:read", description: "Stored audit results.", params: "from, to, date_field (created_at|replied_at), agent, email, team, sentiment, client_sentiment, limit (max 200), page" },
  { path: "/api/dev/results/{id}", scope: "results:read", description: "One stored result.", params: "" },
  { path: "/api/dev/dashboard", scope: "dashboard:read", description: "Dashboard style aggregates.", params: "from, to" },
  { path: "/api/dev/engagement", scope: "engagement:read", description: "Per agent engagement summary.", params: "from, email, limit (max 500)" },
  { path: "/api/dev/activity-logs", scope: "activity:read", description: "System activity logs.", params: "email, action_type, status, area, search, from, to, include_routine, limit (max 500), page" },
  { path: "/api/dev/sessions", scope: "activity:read", description: "User activity sessions.", params: "email, status, from, to, limit (max 500), page" },
  { path: "/api/dev/agents", scope: "agents:read", description: "Agent mappings, supervisor teams and members.", params: "include_inactive" },
  { path: "/api/dev/disputes", scope: "disputes:read", description: "Verdict disputes.", params: "status, from, to, limit (max 200), page" },
  { path: "/api/dev/snippets", scope: "snippets:read", description: "AI calibration snippets.", params: "active, limit (max 200)" },
  { path: "/api/dev/prompt", scope: "prompt:read", description: "Active audit prompt.", params: "include_original" },
  { path: "/api/dev/automatic-audit", scope: "automation:read", description: "Recent automatic audit runs and failed items.", params: "run_id, limit (max 100)" },
  { path: "/api/dev/roles", scope: "roles:read", description: "Role permission matrix and role grants.", params: "" },
  { path: "/api/dev/api-vault", scope: "vault:read", description: "Vault key labels and active flags only.", params: "" },
];
