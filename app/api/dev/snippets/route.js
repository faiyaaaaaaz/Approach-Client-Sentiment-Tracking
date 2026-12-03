import { developerEndpoint, must, readLimit } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const COLUMNS =
  "id, title, applies_to, wrong_verdict, correct_verdict, rule_text, applies_when, does_not_apply_when, example_context, source_dispute_id, source_conversation_id, is_active, created_at, updated_at";

export const GET = developerEndpoint("snippets:read", async ({ adminClient, params }) => {
  const limit = readLimit(params, 100, 200);
  const active = params.get("active");

  let query = adminClient
    .from("ai_calibration_snippets")
    .select(COLUMNS)
    .order("updated_at", { ascending: false })
    .limit(limit);
  if (active === "true") query = query.eq("is_active", true);
  if (active === "false") query = query.eq("is_active", false);

  const snippets = must(await query, "Could not load calibration snippets") || [];
  return { snippets, meta: { limit, returned: snippets.length } };
});
