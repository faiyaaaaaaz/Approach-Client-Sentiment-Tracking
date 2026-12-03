import { developerEndpoint, must } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const PROMPT_KEY = "audit_review_prompt";

export const GET = developerEndpoint("prompt:read", async ({ adminClient, params }) => {
  const includeOriginal = params.get("include_original") === "true";

  const row = must(
    await adminClient
      .from("admin_prompt_configs")
      .select("prompt_key, original_prompt, live_prompt, created_at, updated_at, updated_by_email")
      .eq("prompt_key", PROMPT_KEY)
      .maybeSingle(),
    "Could not load the prompt"
  );

  if (!row) return { prompt: null, note: "No saved prompt configuration. The built-in trusted prompt is in use." };

  const livePrompt = String(row.live_prompt || "");

  return {
    prompt: {
      prompt_key: row.prompt_key,
      live_prompt: livePrompt,
      live_prompt_length: livePrompt.length,
      differs_from_original: livePrompt.trim() !== String(row.original_prompt || "").trim(),
      original_prompt: includeOriginal ? row.original_prompt || "" : undefined,
      created_at: row.created_at,
      updated_at: row.updated_at,
      updated_by_email: row.updated_by_email || null,
    },
  };
});
