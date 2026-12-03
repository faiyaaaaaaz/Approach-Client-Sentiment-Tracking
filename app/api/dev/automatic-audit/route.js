import { developerEndpoint, must, omitKeys, readLimit, textParam } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = developerEndpoint("automation:read", async ({ adminClient, params }) => {
  const limit = readLimit(params, 30, 100);
  const runId = textParam(params, "run_id");

  const runsResult = await adminClient
    .from("automatic_audit_runs")
    .select("*", { count: "exact" })
    .order("audit_date", { ascending: false })
    .limit(limit);
  const runs = (must(runsResult, "Could not load automatic audit runs") || []).map((run) =>
    omitKeys(run, ["lease_token", "fetch_state"])
  );

  let failuresQuery = adminClient
    .from("automatic_audit_items")
    .select("run_id, conversation_id, status, attempts, last_error, updated_at", { count: "exact" })
    .not("last_error", "is", null)
    .order("updated_at", { ascending: false })
    .limit(100);
  if (runId) failuresQuery = failuresQuery.eq("run_id", runId);
  const failuresResult = await failuresQuery;
  const failures = must(failuresResult, "Could not load automatic audit failures") || [];

  return {
    runs,
    failures,
    meta: {
      run_count: runs.length,
      total_runs: Number.isFinite(runsResult.count) ? runsResult.count : null,
      failure_count: Number.isFinite(failuresResult.count) ? failuresResult.count : null,
      failures_returned: failures.length,
      failures_cap: 100,
    },
  };
});
