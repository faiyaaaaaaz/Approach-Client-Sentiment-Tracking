import { cleanSearch, developerEndpoint, must, readDate, readLimit, readPage, textParam } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COLUMNS =
  "id, run_id, conversation_id, replied_at, csat_score, agent_name, employee_name, employee_email, team_name, employee_match_status, ai_verdict, review_sentiment, client_sentiment, resolution_status, error, created_at, automatic_audit_run_id";

export const GET = developerEndpoint("results:read", async ({ adminClient, params }) => {
  const limit = readLimit(params, 50, 200);
  const page = readPage(params);
  const dateField = textParam(params, "date_field") === "replied_at" ? "replied_at" : "created_at";
  const from = readDate(params, "from");
  const to = readDate(params, "to", true);
  const email = textParam(params, "email").toLowerCase();
  const agent = cleanSearch(params.get("agent"));
  const team = textParam(params, "team");
  const sentiment = textParam(params, "sentiment");
  const clientSentiment = textParam(params, "client_sentiment");

  let query = adminClient
    .from("audit_results")
    .select(COLUMNS, { count: "exact" })
    .order("created_at", { ascending: false })
    .range(page * limit, page * limit + limit - 1);

  if (from) query = query.gte(dateField, from);
  if (to) query = query.lte(dateField, to);
  if (email) query = query.ilike("employee_email", cleanSearch(email));
  if (agent) {
    const pattern = `%${agent}%`;
    query = query.or(`employee_name.ilike.${pattern},agent_name.ilike.${pattern},employee_email.ilike.${pattern}`);
  }
  if (team) query = query.eq("team_name", team);
  if (sentiment) query = query.eq("review_sentiment", sentiment);
  if (clientSentiment) query = query.eq("client_sentiment", clientSentiment);

  const result = await query;
  const rows = must(result, "Could not load results") || [];

  return {
    results: rows,
    meta: {
      page,
      limit,
      returned: rows.length,
      total: Number.isFinite(result.count) ? result.count : null,
      has_more: Number.isFinite(result.count) ? (page + 1) * limit < result.count : rows.length === limit,
      date_field: dateField,
    },
  };
});
