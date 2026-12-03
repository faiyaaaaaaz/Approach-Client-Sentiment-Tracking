import { developerEndpoint, must, readDate } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PAGE_SIZE = 1000;
const MAX_ROWS = 50000;

function bump(map, key) {
  const label = String(key || "").trim() || "Unknown";
  map.set(label, (map.get(label) || 0) + 1);
}

function toObject(map) {
  return Object.fromEntries(Array.from(map.entries()).sort((a, b) => b[1] - a[1]));
}

export const GET = developerEndpoint("dashboard:read", async ({ adminClient, params }) => {
  const from = readDate(params, "from");
  const to = readDate(params, "to", true);

  const rows = [];
  let offset = 0;
  while (offset < MAX_ROWS) {
    let query = adminClient
      .from("audit_results")
      .select("id, conversation_id, replied_at, csat_score, agent_name, employee_name, employee_email, team_name, review_sentiment, client_sentiment, resolution_status, error, created_at")
      .order("created_at", { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);
    if (from) query = query.gte("created_at", from);
    if (to) query = query.lte("created_at", to);
    const batch = must(await query, "Could not load dashboard data") || [];
    rows.push(...batch);
    if (batch.length < PAGE_SIZE) break;
    offset += PAGE_SIZE;
  }

  const reviewSentiment = new Map();
  const clientSentiment = new Map();
  const resolution = new Map();
  const byDay = new Map();
  const teams = new Map();
  const agents = new Map();
  const conversations = new Set();
  let errors = 0;
  let csatSum = 0;
  let csatCount = 0;

  for (const row of rows) {
    if (row.error) {
      errors += 1;
      continue;
    }
    conversations.add(row.conversation_id);
    bump(reviewSentiment, row.review_sentiment);
    bump(clientSentiment, row.client_sentiment);
    bump(resolution, row.resolution_status);
    const day = String(row.created_at || "").slice(0, 10);
    if (day) byDay.set(day, (byDay.get(day) || 0) + 1);

    const missed = String(row.review_sentiment || "").toLowerCase() === "missed opportunity";
    const teamKey = String(row.team_name || "").trim() || "Unassigned";
    const team = teams.get(teamKey) || { team: teamKey, results: 0, missed_opportunities: 0 };
    team.results += 1;
    if (missed) team.missed_opportunities += 1;
    teams.set(teamKey, team);

    const agentKey = String(row.employee_email || row.employee_name || row.agent_name || "").trim().toLowerCase() || "unknown";
    const agent = agents.get(agentKey) || {
      agent: row.employee_name || row.agent_name || agentKey,
      employee_email: row.employee_email || null,
      team_name: row.team_name || null,
      results: 0,
      missed_opportunities: 0,
    };
    agent.results += 1;
    if (missed) agent.missed_opportunities += 1;
    agents.set(agentKey, agent);

    const csat = Number(row.csat_score);
    if (Number.isFinite(csat) && csat > 0) {
      csatSum += csat;
      csatCount += 1;
    }
  }

  const validResults = rows.length - errors;
  const dailyEntries = Array.from(byDay.entries()).sort((a, b) => (a[0] < b[0] ? 1 : -1)).slice(0, 60);

  return {
    summary: {
      total_rows: rows.length,
      valid_results: validResults,
      error_rows: errors,
      unique_conversations: conversations.size,
      average_csat: csatCount ? Number((csatSum / csatCount).toFixed(2)) : null,
      missed_opportunities: reviewSentiment.get("Missed Opportunity") || 0,
    },
    by_review_sentiment: toObject(reviewSentiment),
    by_client_sentiment: toObject(clientSentiment),
    by_resolution_status: toObject(resolution),
    by_team: Array.from(teams.values()).sort((a, b) => b.results - a.results).slice(0, 100),
    top_agents: Array.from(agents.values()).sort((a, b) => b.results - a.results).slice(0, 50),
    daily_counts: Object.fromEntries(dailyEntries),
    meta: { from: from || null, to: to || null, row_cap: MAX_ROWS, truncated: rows.length >= MAX_ROWS },
  };
});
