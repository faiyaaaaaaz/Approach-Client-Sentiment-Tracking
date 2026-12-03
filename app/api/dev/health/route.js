import { countRows, developerEndpoint, omitKeys } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COUNT_TABLES = [
  "audit_results",
  "audit_runs",
  "agent_mappings",
  "supervisor_teams",
  "verdict_disputes",
  "ai_calibration_snippets",
  "user_activity_sessions",
  "system_activity_logs",
];

export const GET = developerEndpoint("health:read", async ({ adminClient }) => {
  const started = Date.now();
  const latestResult = await adminClient
    .from("audit_results")
    .select("created_at")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();

  const database = {
    connected: !latestResult.error,
    latency_ms: Date.now() - started,
    error: latestResult.error ? latestResult.error.message || "Query failed." : null,
  };

  const counts = {};
  const countValues = await Promise.all(COUNT_TABLES.map((table) => countRows(adminClient, table)));
  COUNT_TABLES.forEach((table, index) => {
    counts[table] = countValues[index];
  });

  let latestRun = null;
  let runError = null;
  const runResult = await adminClient
    .from("automatic_audit_runs")
    .select("*")
    .order("audit_date", { ascending: false })
    .limit(1);
  if (runResult.error) runError = runResult.error.message || "Could not read automatic audit runs.";
  else latestRun = omitKeys(runResult.data?.[0] || null, ["lease_token", "fetch_state"]);

  let itemCounts = null;
  if (latestRun?.id) {
    const statuses = ["pending", "success", "skipped", "failed"];
    const values = await Promise.all(
      statuses.map(async (status) => {
        const { count, error } = await adminClient
          .from("automatic_audit_items")
          .select("conversation_id", { count: "exact", head: true })
          .eq("run_id", latestRun.id)
          .eq("status", status);
        return error ? null : count;
      })
    );
    itemCounts = Object.fromEntries(statuses.map((status, index) => [status, values[index]]));
  }

  let scheduler = null;
  try {
    const schedulerResult = await adminClient.rpc("automatic_audit_scheduler_health");
    scheduler = schedulerResult.error ? { installed: false } : schedulerResult.data;
  } catch {
    scheduler = { installed: false };
  }

  const secret = String(process.env.AUTOMATIC_AUDIT_SECRET || "");

  return {
    checked_at: new Date().toISOString(),
    database,
    counts,
    latest_result_created_at: latestResult.data?.created_at || null,
    automatic_audit: {
      secret_configured: secret.length >= 32,
      latest_run: latestRun,
      latest_run_item_counts: itemCounts,
      scheduler,
      error: runError,
    },
  };
});
