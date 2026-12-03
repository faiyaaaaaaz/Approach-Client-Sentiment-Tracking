import { developerEndpoint, must, readDate, readLimit, readPage, textParam } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COLUMNS =
  "id, result_id, conversation_id, agent_name, employee_name, employee_email, team_name, status, current_review_status, corrected_review_status, reason, master_admin_decision_note, submitted_by_name, submitted_by_email, reviewed_by_name, reviewed_by_email, reviewed_at, created_at, updated_at";

export const GET = developerEndpoint("disputes:read", async ({ adminClient, params }) => {
  const limit = readLimit(params, 100, 200);
  const page = readPage(params);
  const status = textParam(params, "status").toLowerCase();
  const from = readDate(params, "from");
  const to = readDate(params, "to", true);

  let query = adminClient
    .from("verdict_disputes")
    .select(COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * limit, page * limit + limit - 1);

  if (status && status !== "all") query = query.eq("status", status);
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lte("created_at", to);

  const result = await query;
  const disputes = must(result, "Could not load disputes") || [];

  return {
    disputes,
    meta: { page, limit, returned: disputes.length, total: Number.isFinite(result.count) ? result.count : null },
  };
});
