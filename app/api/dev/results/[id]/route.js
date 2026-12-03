import { DeveloperApiError, developerEndpoint, must, omitKeys } from "../../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = developerEndpoint("results:read", async ({ adminClient, routeParams }) => {
  const id = String(routeParams?.id || "").trim();
  if (!/^[A-Za-z0-9_-]{1,100}$/.test(id)) throw new DeveloperApiError(400, "A valid result id is required.");

  const result = await adminClient.from("audit_results").select("*").eq("id", id).maybeSingle();
  const row = must(result, "Could not load the result");
  if (!row) throw new DeveloperApiError(404, "Result not found.");

  return { result: omitKeys(row, ["client_email"]) };
});
