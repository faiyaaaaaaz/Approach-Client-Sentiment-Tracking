import { cleanSearch, developerEndpoint, must, readDate, readLimit, readPage, textParam } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COLUMNS =
  "id, created_at, actor_email, actor_name, actor_role, action_type, action_label, area, target_type, target_id, target_label, status, description, is_sensitive, metadata, request_path";

export const GET = developerEndpoint("activity:read", async ({ adminClient, params }) => {
  const limit = readLimit(params, 100, 500);
  const page = readPage(params);
  const email = textParam(params, "email").toLowerCase();
  const actionType = textParam(params, "action_type");
  const status = textParam(params, "status");
  const area = textParam(params, "area");
  const search = cleanSearch(params.get("search"));
  const from = readDate(params, "from") || readDate(params, "start_date");
  const to = readDate(params, "to", true) || readDate(params, "end_date", true);
  const includeRoutine = params.get("include_routine") === "true";

  let query = adminClient
    .from("system_activity_logs")
    .select(COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * limit, page * limit + limit - 1);

  if (email) query = query.eq("actor_email", email);
  if (actionType) query = query.eq("action_type", actionType);
  if (status) query = query.eq("status", status);
  if (area) query = query.eq("area", area);
  if (!includeRoutine && !actionType) {
    query = query.not("action_type", "in", '("page_viewed","session_heartbeat","developer_api_request")');
  }
  if (from) query = query.gte("created_at", from);
  if (to) query = query.lte("created_at", to);
  if (search) {
    const pattern = `%${search}%`;
    query = query.or(
      [
        `actor_email.ilike.${pattern}`,
        `actor_name.ilike.${pattern}`,
        `action_type.ilike.${pattern}`,
        `action_label.ilike.${pattern}`,
        `area.ilike.${pattern}`,
        `target_label.ilike.${pattern}`,
        `description.ilike.${pattern}`,
        `request_path.ilike.${pattern}`,
      ].join(",")
    );
  }

  const result = await query;
  const logs = must(result, "Could not load activity logs") || [];

  return {
    logs,
    meta: {
      page,
      limit,
      returned: logs.length,
      total: Number.isFinite(result.count) ? result.count : null,
      include_routine: includeRoutine,
      note: includeRoutine ? undefined : "page_viewed, session_heartbeat and developer_api_request rows are hidden unless include_routine=true or action_type is set.",
    },
  };
});
