import { developerEndpoint, must } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = developerEndpoint("roles:read", async ({ adminClient }) => {
  const [matrixResult, grantsResult] = await Promise.all([
    adminClient
      .from("role_permission_matrix")
      .select("role_key, permissions, updated_at, updated_by_email")
      .order("role_key", { ascending: true })
      .limit(200),
    adminClient
      .from("user_role_grants")
      .select("email, role, is_active")
      .order("email", { ascending: true })
      .limit(2000),
  ]);

  const matrix = must(matrixResult, "Could not load the role permission matrix") || [];
  const grants = must(grantsResult, "Could not load role grants") || [];

  return {
    role_permission_matrix: matrix,
    role_grants: grants,
    meta: { role_count: matrix.length, grant_count: grants.length },
  };
});
