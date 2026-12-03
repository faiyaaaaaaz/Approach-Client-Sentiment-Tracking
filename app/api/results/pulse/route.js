import { createServerClients, normalizeServerEmail } from "../../../../lib/serverAuth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// A very cheap "has anything changed?" signal for the Dashboard and Results
// pages. It returns only a signature (newest saved result time plus how many
// results were saved in the last 3 days), never result data. Pages poll it
// every few seconds and fetch the real rows only when the signature changes,
// so new audit results appear almost immediately without heavy polling.
function json(data, init = {}) {
  return Response.json(data, { ...init, headers: { "Cache-Control": "no-store", ...(init.headers || {}) } });
}

export async function GET(request) {
  try {
    const token = String(request.headers.get("authorization") || "").replace(/^Bearer\s+/i, "").trim();
    if (!token) return json({ ok: false, error: "Missing access token." }, { status: 401 });

    const { authClient, adminClient } = createServerClients();
    const { data: { user }, error: userError } = await authClient.auth.getUser(token);
    if (userError || !user) return json({ ok: false, error: "Invalid or expired session." }, { status: 401 });
    if (!normalizeServerEmail(user.email).endsWith("@nextventures.io")) return json({ ok: false, error: "Only nextventures.io accounts are allowed." }, { status: 403 });

    const since = new Date(Date.now() - 3 * 86400000).toISOString();
    const [latest, recent] = await Promise.all([
      adminClient.from("audit_results").select("created_at").order("created_at", { ascending: false }).limit(1).maybeSingle(),
      adminClient.from("audit_results").select("id", { count: "exact", head: true }).gte("created_at", since),
    ]);
    if (latest.error || recent.error) throw new Error((latest.error || recent.error).message || "Could not check for new results.");

    const newest = latest.data?.created_at || "";
    return json({ ok: true, signature: `${newest}|${recent.count ?? 0}`, newest_result_at: newest || null });
  } catch (error) {
    return json({ ok: false, error: error instanceof Error ? error.message : "Could not check for new results." }, { status: 500 });
  }
}
