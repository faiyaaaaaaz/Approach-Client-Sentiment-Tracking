import { developerEndpoint, must } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = developerEndpoint("agents:read", async ({ adminClient, params }) => {
  const includeInactive = params.get("include_inactive") === "true";

  let mappingsQuery = adminClient
    .from("agent_mappings")
    .select("id, intercom_agent_name, employee_name, employee_email, team_name, notes, is_active, created_at, updated_at")
    .order("employee_name", { ascending: true })
    .limit(5000);
  let teamsQuery = adminClient
    .from("supervisor_teams")
    .select("id, supervisor_name, supervisor_email, notes, is_active, created_at, updated_at")
    .order("supervisor_name", { ascending: true })
    .limit(1000);
  let membersQuery = adminClient
    .from("supervisor_team_members")
    .select("id, supervisor_team_id, employee_name, employee_email, intercom_agent_name, team_name, is_active")
    .order("employee_name", { ascending: true })
    .limit(10000);

  if (!includeInactive) {
    mappingsQuery = mappingsQuery.eq("is_active", true);
    teamsQuery = teamsQuery.eq("is_active", true);
    membersQuery = membersQuery.eq("is_active", true);
  }

  const [mappingsResult, teamsResult, membersResult] = await Promise.all([mappingsQuery, teamsQuery, membersQuery]);
  const mappings = must(mappingsResult, "Could not load agent mappings") || [];
  const teams = must(teamsResult, "Could not load supervisor teams") || [];
  const members = must(membersResult, "Could not load supervisor team members") || [];

  const membersByTeam = new Map();
  for (const member of members) {
    const list = membersByTeam.get(member.supervisor_team_id) || [];
    list.push(member);
    membersByTeam.set(member.supervisor_team_id, list);
  }

  return {
    agent_mappings: mappings,
    supervisor_teams: teams.map((team) => ({ ...team, members: membersByTeam.get(team.id) || [] })),
    meta: {
      include_inactive: includeInactive,
      mapping_count: mappings.length,
      supervisor_team_count: teams.length,
      member_count: members.length,
    },
  };
});
