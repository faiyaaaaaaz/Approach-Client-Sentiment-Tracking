import { developerEndpoint, must } from "../../../../lib/developerKeys";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

// Labels and active flags only. Never values, masked values or fingerprints.
export const GET = developerEndpoint("vault:read", async ({ adminClient }) => {
  const rows =
    must(
      await adminClient
        .from("api_keys")
        .select("id, key_type, key_label, is_active, updated_at")
        .order("key_type", { ascending: true })
        .order("updated_at", { ascending: false })
        .limit(200),
      "Could not load vault labels"
    ) || [];

  return {
    keys: rows.map((row) => ({
      id: row.id,
      key_type: row.key_type,
      key_label: row.key_label,
      is_active: Boolean(row.is_active),
      updated_at: row.updated_at,
    })),
  };
});
