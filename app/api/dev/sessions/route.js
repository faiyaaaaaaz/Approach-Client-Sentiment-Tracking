import { developerEndpoint, must, readDate, readLimit, readPage, textParam } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COLUMNS = "id, email, full_name, role, started_at, last_seen_at, ended_at, duration_seconds, status, created_at, updated_at";

export const GET = developerEndpoint("activity:read", async ({ adminClient, params }) => {
  const limit = readLimit(params, 100, 500);
  const page = readPage(params);
  const email = textParam(params, "email").toLowerCase();
  const status = textParam(params, "status");
  const from = readDate(params, "from");
  const to = readDate(params, "to", true);

  let query = adminClient
    .from("user_activity_sessions")
    .select(COLUMNS, { count: "exact" })
    .order("last_seen_at", { ascending: false })
    .range(page * limit, page * limit + limit - 1);

  if (email) query = query.eq("email", email);
  if (status) query = query.eq("status", status);
  if (from) query = query.gte("started_at", from);
  if (to) query = query.lte("started_at", to);

  const result = await query;
  const sessions = must(result, "Could not load sessions") || [];

  return {
    sessions,
    meta: { page, limit, returned: sessions.length, total: Number.isFinite(result.count) ? result.count : null },
  };
});
