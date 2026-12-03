import { developerEndpoint } from "../../../lib/developerKeys";
import { DEVELOPER_ENDPOINTS, DEVELOPER_SCOPES, RATE_LIMIT_PER_MINUTE } from "../../../lib/developerApiCatalog";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export const GET = developerEndpoint("", async ({ key }) => ({
  name: "NEXT Ventures audit app read-only developer API",
  read_only: true,
  rate_limit_per_minute: RATE_LIMIT_PER_MINUTE,
  key: {
    id: key.id,
    name: key.name,
    prefix: key.prefix,
    scopes: key.scopes,
    expires_at: key.expires_at,
  },
  scopes: DEVELOPER_SCOPES.map((scope) => ({ ...scope, granted: key.scopes.includes(scope.key) })),
  endpoints: DEVELOPER_ENDPOINTS.map((endpoint) => ({
    ...endpoint,
    allowed: !endpoint.scope || key.scopes.includes(endpoint.scope),
  })),
}));
