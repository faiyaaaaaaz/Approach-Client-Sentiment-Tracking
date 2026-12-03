import { authenticateServerRequest, normalizeServerEmail } from "../../../../lib/serverAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function json(data, init = {}) {
  return Response.json(data, { ...init, headers: { "Cache-Control": "no-store", ...(init.headers || {}) } });
}

function toDate(value) {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
}

function latest(current, candidate) {
  const a = toDate(current);
  const b = toDate(candidate);
  return b && (!a || b > a) ? b.toISOString() : current || null;
}

function companyIdentityKey(value) {
  const email = normalizeServerEmail(value);
  const [localPart, domain] = email.split("@");
  return localPart && (domain === "nextventures.io" || domain === "wearenext.io")
    ? localPart
    : email;
}

function normalizedIdentity(value) {
  return String(value || "").trim().toLowerCase();
}

function dhakaWeekStart() {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Dhaka", year: "numeric", month: "2-digit", day: "2-digit", weekday: "short" })
    .formatToParts(new Date()).reduce((acc, part) => ({ ...acc, [part.type]: part.value }), {});
  const base = new Date(`${parts.year}-${parts.month}-${parts.day}T00:00:00+06:00`);
  const dayIndex = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"].indexOf(parts.weekday);
  const daysFromMonday = (dayIndex + 6) % 7;
  base.setUTCDate(base.getUTCDate() - daysFromMonday);
  return base;
}

export async function GET(request) {
  try {
    const auth = await authenticateServerRequest(request);
    if (!auth.ok) return json({ ok: false, error: auth.error }, { status: auth.status });

    const [mappingResult, teamResult, memberResult] = await Promise.all([
      auth.adminClient.from("agent_mappings").select("employee_name,employee_email,intercom_agent_name,team_name,is_active").eq("is_active", true).order("employee_name", { ascending: true }).limit(5000),
      auth.adminClient.from("supervisor_teams").select("id,supervisor_name,supervisor_email,is_active,updated_at").eq("is_active", true).order("supervisor_name", { ascending: true }).limit(1000),
      auth.adminClient.from("supervisor_team_members").select("supervisor_team_id,employee_name,employee_email,intercom_agent_name,team_name,is_active").eq("is_active", true).limit(10000),
    ]);
    const mappingError = mappingResult.error || teamResult.error || memberResult.error;
    if (mappingError) throw new Error(mappingError.message || "Could not load the engagement roster.");
    const mappings = mappingResult.data;
    const activeSupervisorTeams = (teamResult.data || []).map((team) => ({
      id: team.id,
      name: team.supervisor_name || "Unnamed supervisor team",
      updated_at: team.updated_at || null,
    }));
    const teamNamesById = new Map(activeSupervisorTeams.map((team) => [String(team.id), team.name]));
    const supervisorTeamsByIdentity = new Map();
    const addTeamForIdentity = (identity, teamName) => {
      if (!identity || !teamName) return;
      const names = supervisorTeamsByIdentity.get(identity) || [];
      if (!names.includes(teamName)) names.push(teamName);
      supervisorTeamsByIdentity.set(identity, names);
    };
    for (const member of memberResult.data || []) {
      const email = normalizeServerEmail(member.employee_email);
      const employeeName = normalizedIdentity(member.employee_name);
      const intercomName = normalizedIdentity(member.intercom_agent_name);
      const teamName = teamNamesById.get(String(member.supervisor_team_id));
      if (!teamName) continue;
      if (email) addTeamForIdentity(`email:${email}`, teamName);
      if (email) addTeamForIdentity(`company:${companyIdentityKey(email)}`, teamName);
      if (employeeName) addTeamForIdentity(`name:${employeeName}`, teamName);
      if (intercomName) addTeamForIdentity(`intercom:${intercomName}`, teamName);
    }

    const findSupervisorTeamNames = (row) => {
      const email = normalizeServerEmail(row?.employee_email);
      const employeeName = normalizedIdentity(row?.employee_name);
      const intercomName = normalizedIdentity(row?.intercom_agent_name);
      const identities = [
        email ? `email:${email}` : "",
        email ? `company:${companyIdentityKey(email)}` : "",
        employeeName ? `name:${employeeName}` : "",
        intercomName ? `intercom:${intercomName}` : "",
      ].filter(Boolean);
      return Array.from(new Set(identities.flatMap((identity) => supervisorTeamsByIdentity.get(identity) || [])));
    };

    const rosterCandidates = [
      ...(Array.isArray(mappings) ? mappings : []),
      ...(memberResult.data || []),
      ...activeSupervisorTeams.map((team) => {
        const source = (teamResult.data || []).find((row) => String(row.id) === String(team.id));
        return {
          employee_name: source?.supervisor_name || team.name,
          employee_email: source?.supervisor_email || "",
          intercom_agent_name: "",
          team_name: "Supervisor",
          is_supervisor: true,
        };
      }),
    ];
    const rosterByIdentity = new Map();
    for (const candidate of rosterCandidates) {
      const employeeEmail = normalizeServerEmail(candidate?.employee_email);
      const employeeName = String(candidate?.employee_name || "").trim();
      const intercomName = String(candidate?.intercom_agent_name || "").trim();
      const identityKey = employeeEmail
        ? `email:${companyIdentityKey(employeeEmail)}`
        : intercomName
          ? `intercom:${normalizedIdentity(intercomName)}`
          : `name:${normalizedIdentity(employeeName)}`;
      if (!employeeName && !employeeEmail && !intercomName) continue;
      const existing = rosterByIdentity.get(identityKey) || {};
      const merged = {
        ...candidate,
        ...existing,
        employee_name: existing.employee_name || employeeName || intercomName || employeeEmail,
        employee_email: existing.employee_email || employeeEmail,
        intercom_agent_name: existing.intercom_agent_name || intercomName,
        team_name: existing.team_name || String(candidate?.team_name || "").trim() || "Unassigned",
        is_supervisor: Boolean(existing.is_supervisor || candidate?.is_supervisor),
      };
      merged.identity_key = identityKey;
      merged.supervisor_team_names = findSupervisorTeamNames(merged);
      rosterByIdentity.set(identityKey, merged);
    }
    let roster = Array.from(rosterByIdentity.values());
    if (!auth.canViewAllEngagement) roster = roster.filter((row) => row.employee_email === auth.email);
    if (!roster.some((row) => row.employee_email === auth.email) && !auth.canViewAllEngagement) {
      const ownAgent = { employee_name: auth.profile.full_name || auth.email, employee_email: auth.email, intercom_agent_name: "", team_name: "" };
      roster.push({ ...ownAgent, supervisor_team_names: findSupervisorTeamNames(ownAgent) });
    }

    const emails = Array.from(new Set(roster.map((row) => row.employee_email).filter(Boolean)));
    if (!roster.length) return json({ ok: true, scope: auth.canViewAllEngagement ? "all_agents" : "own", rows: [], supervisorTeams: activeSupervisorTeams, summary: {} });

    const emptyResult = { data: [], error: null };
    const [sessionsResult, loginsResult, viewsResult, resultsResult, statesResult, opensResult] = await Promise.all([
      emails.length ? auth.adminClient.from("user_activity_sessions").select("email,started_at,last_seen_at").in("email", emails).order("last_seen_at", { ascending: false }).limit(20000) : emptyResult,
      // Sign-ins and sign-outs are queried on their own so the far larger volume
      // of page views can never push an agent's last login out of the window.
      emails.length ? auth.adminClient.from("system_activity_logs").select("actor_email,action_type,created_at,metadata").in("actor_email", emails).in("action_type", ["session_started", "session_ended"]).order("created_at", { ascending: false }).limit(20000) : emptyResult,
      emails.length ? auth.adminClient.from("system_activity_logs").select("actor_email,target_id,action_type,created_at,metadata").in("actor_email", emails).in("action_type", ["page_viewed", "result_opened"]).order("created_at", { ascending: false }).limit(20000) : emptyResult,
      auth.adminClient.from("audit_results").select("id,conversation_id,employee_name,employee_email,agent_name,team_name,review_sentiment,created_at,replied_at,error").order("created_at", { ascending: false }).limit(50000),
      emails.length ? auth.adminClient.from("result_engagement_state").select("actor_email,result_id,first_opened_at,last_opened_at,conversation_opened_at,open_count,is_missed_approach").in("actor_email", emails).order("last_opened_at", { ascending: false }).limit(50000) : emptyResult,
      emails.length ? auth.adminClient.from("agent_engagement_events").select("actor_email,source_page,occurred_at,result_id").in("actor_email", emails).in("event_type", ["conversation_preview_loaded", "result_opened"]).order("occurred_at", { ascending: false }).limit(50000) : emptyResult,
    ]);
    const firstError = sessionsResult.error || loginsResult.error || viewsResult.error || resultsResult.error || statesResult.error || opensResult.error;
    if (firstError) throw new Error(firstError.message || "Could not load engagement data.");

    const sessions = Array.isArray(sessionsResult.data) ? sessionsResult.data : [];
    const views = Array.isArray(viewsResult.data) ? viewsResult.data : [];
    const authEvents = Array.isArray(loginsResult.data) ? loginsResult.data : [];
    const dayKey = (value) => { const date = toDate(value); return date ? new Date(date.getTime() + 6 * 3600000).toISOString().slice(0, 10) : ""; };
    const todayKey = dayKey(new Date());
    const sevenDaysAgo = new Date(Date.now() - 7 * 86400000);
    const results = (Array.isArray(resultsResult.data) ? resultsResult.data : []).filter((row) => !row.error);
    const states = Array.isArray(statesResult.data) ? statesResult.data : [];
    const openedEvents = Array.isArray(opensResult.data) ? opensResult.data : [];
    const weekStart = dhakaWeekStart();
    const now = new Date();

    const resultMatchesAgent = (result, agent) => {
      const resultEmail = normalizeServerEmail(result?.employee_email);
      const agentEmail = normalizeServerEmail(agent?.employee_email);
      if (resultEmail && agentEmail && companyIdentityKey(resultEmail) === companyIdentityKey(agentEmail)) return true;
      const agentNames = new Set([
        normalizedIdentity(agent?.employee_name),
        normalizedIdentity(agent?.intercom_agent_name),
      ].filter(Boolean));
      return [result?.employee_name, result?.agent_name].some((value) => agentNames.has(normalizedIdentity(value)));
    };

    const rows = roster.map((agent) => {
      const email = agent.employee_email;
      const agentSessions = sessions.filter((row) => normalizeServerEmail(row.email) === email);
      const agentViews = views.filter((row) => normalizeServerEmail(row.actor_email) === email);
      const agentAuthEvents = authEvents.filter((row) => normalizeServerEmail(row.actor_email) === email);
      const agentResults = results.filter((row) => resultMatchesAgent(row, agent));
      const stateByResult = new Map(states.filter((row) => normalizeServerEmail(row.actor_email) === email).map((row) => [String(row.result_id), row]));
      const weeklyResults = agentResults.filter((row) => (toDate(row.created_at) || toDate(row.replied_at)) >= weekStart);
      const weeklyMisses = weeklyResults.filter((row) => String(row.review_sentiment || "").toLowerCase() === "missed opportunity");
      const openedWeekly = weeklyResults.filter((row) => toDate(stateByResult.get(String(row.id))?.conversation_opened_at) >= weekStart);
      const openedMisses = weeklyMisses.filter((row) => toDate(stateByResult.get(String(row.id))?.conversation_opened_at) >= weekStart);
      const unopenedResults = agentResults.filter((row) => !stateByResult.get(String(row.id))?.conversation_opened_at);
      const unopenedMisses = unopenedResults.filter((row) => String(row.review_sentiment || "").toLowerCase() === "missed opportunity");
      const delays = agentResults.map((row) => {
        const published = toDate(row.created_at);
        const opened = toDate(stateByResult.get(String(row.id))?.first_opened_at);
        return published && opened && opened >= published ? (opened - published) / 3600000 : null;
      }).filter((value) => value !== null);
      const dashboardViews = agentViews.filter((row) => row.target_id === "/");
      const resultsViews = agentViews.filter((row) => row.target_id === "/results");
      const resultOpens = openedEvents.filter((row) => normalizeServerEmail(row.actor_email) === email);
      const dashboardResultOpens = resultOpens.filter((row) => row.source_page === "/");
      const resultsPageResultOpens = resultOpens.filter((row) => row.source_page === "/results");
      const lastConversationOpened = Array.from(stateByResult.values()).reduce((value, row) => latest(value, row.conversation_opened_at), null);
      const loginEvents = agentAuthEvents.filter((row) => row.action_type === "session_started");
      const recentLogins = loginEvents.filter((row) => toDate(row.created_at) >= sevenDaysAgo);
      const recentVisits = agentViews.filter((row) => row.action_type === "page_viewed" && toDate(row.created_at) >= sevenDaysAgo);
      const lastLoggedLogin = loginEvents.reduce((value, row) => latest(value, row.created_at), null);
      const lastLogin = lastLoggedLogin;
      const lastLogout = agentAuthEvents.filter((row) => row.action_type === "session_ended").reduce((value, row) => latest(value, row.created_at), null);
      const lastSessionActivity = agentSessions.reduce((value, row) => latest(value, row.last_seen_at || row.started_at), null);
      const lastLoggedActivity = [...agentViews, ...agentAuthEvents].reduce((value, row) => latest(value, row.created_at), null);
      const lastActive = latest(lastSessionActivity, lastLoggedActivity);

      return {
        employee_name: agent.employee_name || agent.intercom_agent_name || email,
        employee_email: email,
        identity_key: agent.identity_key,
        is_supervisor: Boolean(agent.is_supervisor),
        team_name: agent.team_name || "Unassigned",
        supervisor_team_names: agent.supervisor_team_names || [],
        intercom_agent_name: agent.intercom_agent_name || "",
        last_login_at: lastLogin,
        last_logout_at: lastLogout,
        signed_in_today: Boolean(lastLogin && dayKey(lastLogin) === todayKey),
        logins_last_7_days: recentLogins.length,
        login_days_last_7_days: new Set(recentLogins.map((row) => dayKey(row.created_at))).size,
        app_visit_days_last_7_days: new Set(recentVisits.map((row) => dayKey(row.created_at))).size,
        last_active_at: lastActive,
        dashboard_result_opens: dashboardResultOpens.length,
        results_page_result_opens: resultsPageResultOpens.length,
        last_dashboard_result_open_at: dashboardResultOpens.reduce((value, row) => latest(value, row.occurred_at), null),
        last_results_page_result_open_at: resultsPageResultOpens.reduce((value, row) => latest(value, row.occurred_at), null),
        last_dashboard_visit_at: dashboardViews.reduce((value, row) => latest(value, row.created_at), null),
        last_results_visit_at: resultsViews.reduce((value, row) => latest(value, row.created_at), null),
        last_conversation_opened_at: lastConversationOpened,
        days_since_login: lastLogin ? Math.max(0, Math.floor((now - new Date(lastLogin)) / 86400000)) : null,
        new_results_this_week: weeklyResults.length,
        results_opened_this_week: openedWeekly.length,
        missed_this_week: weeklyMisses.length,
        misses_opened_this_week: openedMisses.length,
        unopened_results: unopenedResults.length,
        unopened_misses: unopenedMisses.length,
        weekly_review_rate: weeklyResults.length ? (openedWeekly.length / weeklyResults.length) * 100 : 0,
        average_first_open_hours: delays.length ? delays.reduce((sum, value) => sum + value, 0) / delays.length : null,
        status: !lastLogin ? "never_logged_in" : unopenedMisses.length ? "misses_unopened" : unopenedResults.length ? "results_unopened" : "up_to_date",
      };
    });

    rows.sort((a, b) => b.unopened_misses - a.unopened_misses || b.unopened_results - a.unopened_results || a.employee_name.localeCompare(b.employee_name));
    return json({
      ok: true,
      scope: auth.canViewAllEngagement ? "all_agents" : "own",
      generated_at: now.toISOString(),
      week_started_at: weekStart.toISOString(),
      supervisorTeams: activeSupervisorTeams,
      supervisorTeamsVersion: activeSupervisorTeams.reduce((latestValue, team) => {
        const value = String(team.updated_at || "");
        return value > latestValue ? value : latestValue;
      }, ""),
      rows,
      summary: {
        agents: rows.length,
        never_logged_in: rows.filter((row) => row.status === "never_logged_in").length,
        not_signed_in_today: rows.filter((row) => !row.signed_in_today).length,
        agents_with_unopened_misses: rows.filter((row) => row.unopened_misses > 0).length,
        unopened_misses: rows.reduce((sum, row) => sum + row.unopened_misses, 0),
        results_opened_this_week: rows.reduce((sum, row) => sum + row.results_opened_this_week, 0),
      },
    });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Could not load Team Engagement." }, { status: 500 });
  }
}
