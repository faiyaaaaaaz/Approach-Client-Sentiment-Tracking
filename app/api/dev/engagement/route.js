import { developerEndpoint, must, readDate, readLimit, textParam } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

function latest(current, candidate) {
  if (!candidate) return current || null;
  if (!current) return candidate;
  return new Date(candidate) > new Date(current) ? candidate : current;
}

function emailKey(value) {
  return String(value || "").trim().toLowerCase();
}

// Thin read-only equivalent of /api/engagement/dashboard that needs no user session.
export const GET = developerEndpoint("engagement:read", async ({ adminClient, params }) => {
  const limit = readLimit(params, 200, 500);
  const from = readDate(params, "from");
  const onlyEmail = emailKey(textParam(params, "email"));

  let eventsQuery = adminClient
    .from("agent_engagement_events")
    .select("actor_email, event_type, source_page, occurred_at")
    .order("occurred_at", { ascending: false })
    .limit(50000);
  let sessionsQuery = adminClient
    .from("user_activity_sessions")
    .select("email, started_at, last_seen_at")
    .order("last_seen_at", { ascending: false })
    .limit(20000);
  let statesQuery = adminClient
    .from("result_engagement_state")
    .select("actor_email, result_id, first_opened_at, last_opened_at, conversation_opened_at, open_count, is_missed_approach")
    .order("last_opened_at", { ascending: false })
    .limit(50000);
  if (from) {
    eventsQuery = eventsQuery.gte("occurred_at", from);
    sessionsQuery = sessionsQuery.gte("started_at", from);
    statesQuery = statesQuery.gte("last_opened_at", from);
  }
  if (onlyEmail) {
    eventsQuery = eventsQuery.eq("actor_email", onlyEmail);
    sessionsQuery = sessionsQuery.eq("email", onlyEmail);
    statesQuery = statesQuery.eq("actor_email", onlyEmail);
  }

  const [mappingsResult, eventsResult, sessionsResult, statesResult] = await Promise.all([
    adminClient.from("agent_mappings").select("employee_name, employee_email, team_name, is_active").eq("is_active", true).limit(5000),
    eventsQuery,
    sessionsQuery,
    statesQuery,
  ]);

  const mappings = must(mappingsResult, "Could not load agent mappings") || [];
  const events = must(eventsResult, "Could not load engagement events") || [];
  const sessions = must(sessionsResult, "Could not load sessions") || [];
  const states = must(statesResult, "Could not load engagement state") || [];

  const agents = new Map();
  const getAgent = (rawEmail) => {
    const key = emailKey(rawEmail);
    if (!key) return null;
    if (!agents.has(key)) {
      agents.set(key, {
        employee_email: key,
        employee_name: null,
        team_name: null,
        sessions: 0,
        last_session_at: null,
        events: 0,
        events_by_type: {},
        last_event_at: null,
        results_tracked: 0,
        results_opened: 0,
        total_opens: 0,
        missed_approach_results: 0,
        last_opened_at: null,
      });
    }
    return agents.get(key);
  };

  for (const mapping of mappings) {
    const agent = getAgent(mapping.employee_email);
    if (agent) {
      agent.employee_name = agent.employee_name || mapping.employee_name || null;
      agent.team_name = agent.team_name || mapping.team_name || null;
    }
  }
  for (const row of sessions) {
    const agent = getAgent(row.email);
    if (!agent) continue;
    agent.sessions += 1;
    agent.last_session_at = latest(agent.last_session_at, row.last_seen_at || row.started_at);
  }
  for (const row of events) {
    const agent = getAgent(row.actor_email);
    if (!agent) continue;
    agent.events += 1;
    const type = String(row.event_type || "unknown");
    agent.events_by_type[type] = (agent.events_by_type[type] || 0) + 1;
    agent.last_event_at = latest(agent.last_event_at, row.occurred_at);
  }
  for (const row of states) {
    const agent = getAgent(row.actor_email);
    if (!agent) continue;
    agent.results_tracked += 1;
    if (row.conversation_opened_at) agent.results_opened += 1;
    agent.total_opens += Number(row.open_count || 0);
    if (row.is_missed_approach) agent.missed_approach_results += 1;
    agent.last_opened_at = latest(agent.last_opened_at, row.last_opened_at);
  }

  const rows = Array.from(agents.values()).map((agent) => ({
    ...agent,
    last_active_at: latest(latest(agent.last_session_at, agent.last_event_at), agent.last_opened_at),
  }));
  rows.sort((a, b) => String(b.last_active_at || "").localeCompare(String(a.last_active_at || "")));

  return {
    generated_at: new Date().toISOString(),
    summary: {
      agents: rows.length,
      agents_with_activity: rows.filter((row) => row.last_active_at).length,
      total_events: events.length,
      total_sessions: sessions.length,
      results_opened: rows.reduce((sum, row) => sum + row.results_opened, 0),
    },
    agents: rows.slice(0, limit),
    meta: { limit, returned: Math.min(limit, rows.length), from: from || null, source_row_cap: 50000 },
  };
});
