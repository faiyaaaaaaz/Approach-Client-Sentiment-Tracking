import { createClient } from "@supabase/supabase-js";
import {
  DeveloperApiError,
  createDeveloperKey,
  listDeveloperKeys,
  revokeDeveloperKey,
} from "../../../../lib/developerKeys";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MASTER_ADMIN_EMAIL = String(process.env.PLATFORM_OWNER_EMAIL || "").trim().toLowerCase();

function json(data, init = {}) {
  return new Response(JSON.stringify(data), {
    status: init.status || 200,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...(init.headers || {}),
    },
  });
}

function getEnv(name) {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

function normalizeEmail(value) {
  return String(value || "").trim().toLowerCase();
}

function normalizeText(value) {
  return String(value || "").trim();
}

function getRequestMeta(request) {
  const forwardedFor = request.headers.get("x-forwarded-for") || "";
  const ipAddress = forwardedFor.split(",")[0]?.trim() || request.headers.get("x-real-ip") || "";
  const userAgent = request.headers.get("user-agent") || "";

  return {
    ip_address: ipAddress || null,
    user_agent: userAgent || null,
    request_path: new URL(request.url).pathname,
  };
}

async function writeActivityLog(adminClient, request, payload) {
  try {
    const meta = getRequestMeta(request);

    await adminClient.from("system_activity_logs").insert({
      actor_user_id: payload.actor_user_id || null,
      actor_email: normalizeEmail(payload.actor_email) || "unknown",
      actor_name: normalizeText(payload.actor_name) || null,
      actor_role: normalizeText(payload.actor_role) || null,
      action_type: normalizeText(payload.action_type) || "admin_action",
      action_label: normalizeText(payload.action_label) || "Admin Action",
      area: normalizeText(payload.area) || "Developer API Keys",
      target_type: normalizeText(payload.target_type) || null,
      target_id: normalizeText(payload.target_id) || null,
      target_label: normalizeText(payload.target_label) || null,
      status: normalizeText(payload.status) || "success",
      description: normalizeText(payload.description) || null,
      is_sensitive: Boolean(payload.is_sensitive),
      safe_before: payload.safe_before || {},
      safe_after: payload.safe_after || {},
      metadata: payload.metadata || {},
      request_path: meta.request_path,
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
      session_id: payload.session_id || null,
    });
  } catch (error) {
    console.warn("[activity-log] developer key log failed", error);
  }
}

function buildActorPayload(auth) {
  return {
    actor_user_id: auth?.user?.id || null,
    actor_email: auth?.email || "",
    actor_name:
      normalizeText(auth?.user?.user_metadata?.full_name) ||
      normalizeText(auth?.user?.user_metadata?.name) ||
      auth?.email ||
      "",
    actor_role: "master_admin",
  };
}

function getSupabaseClients() {
  const supabaseUrl = getEnv("NEXT_PUBLIC_SUPABASE_URL");
  const supabaseAnonKey = getEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY");
  const supabaseServiceRoleKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");

  if (!supabaseUrl || !supabaseAnonKey || !supabaseServiceRoleKey) {
    throw new Error("Missing Supabase environment variables.");
  }

  const authClient = createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const adminClient = createClient(supabaseUrl, supabaseServiceRoleKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  return { authClient, adminClient };
}

async function requireMasterAdmin(request) {
  const authHeader = request.headers.get("authorization") || "";
  const token = authHeader.startsWith("Bearer ")
    ? authHeader.slice("Bearer ".length).trim()
    : "";

  if (!token) {
    return {
      ok: false,
      response: json({ ok: false, error: "Missing access token." }, { status: 401 }),
    };
  }

  const { authClient, adminClient } = getSupabaseClients();

  const {
    data: { user },
    error: userError,
  } = await authClient.auth.getUser(token);

  if (userError || !user) {
    return {
      ok: false,
      response: json({ ok: false, error: "Invalid or expired session." }, { status: 401 }),
    };
  }

  const email = normalizeEmail(user.email);

  if (!MASTER_ADMIN_EMAIL || email !== MASTER_ADMIN_EMAIL) {
    return {
      ok: false,
      response: json({ ok: false, error: "Only the Master Admin can manage developer keys." }, { status: 403 }),
    };
  }

  const { data: profileData } = await adminClient
    .from("profiles")
    .select("id, email, role, is_active")
    .eq("id", user.id)
    .maybeSingle();

  if (profileData && profileData.is_active === false) {
    return {
      ok: false,
      response: json({ ok: false, error: "Your Master Admin profile is inactive." }, { status: 403 }),
    };
  }

  return { ok: true, user, email, adminClient };
}

function errorResponse(error) {
  if (error instanceof DeveloperApiError) {
    return json({ ok: false, error: error.message }, { status: error.status });
  }
  return json(
    { ok: false, error: error instanceof Error ? error.message : "Unknown server error." },
    { status: 500 }
  );
}

export async function GET(request) {
  try {
    const auth = await requireMasterAdmin(request);
    if (!auth.ok) return auth.response;

    const keys = await listDeveloperKeys(auth.adminClient);
    return json({ ok: true, keys });
  } catch (error) {
    return errorResponse(error);
  }
}

export async function POST(request) {
  let auth = null;
  let name = "";

  try {
    auth = await requireMasterAdmin(request);
    if (!auth.ok) return auth.response;

    const body = await request.json().catch(() => ({}));
    name = normalizeText(body?.name);

    const { key, plainKey } = await createDeveloperKey(auth.adminClient, {
      name,
      scopes: body?.scopes,
      expiresInDays: body?.expiresInDays ?? body?.expires_in_days,
      actorEmail: auth.email,
    });

    await writeActivityLog(auth.adminClient, request, {
      ...buildActorPayload(auth),
      action_type: "developer_key_created",
      action_label: "Developer Key Created",
      area: "Developer API Keys",
      target_type: "developer_api_key",
      target_id: key.id,
      target_label: key.name,
      status: "success",
      description: "A read-only developer API key was created from Admin.",
      is_sensitive: true,
      safe_after: {
        name: key.name,
        prefix: key.prefix,
        scopes: key.scopes,
        expires_at: key.expires_at,
      },
    });

    const keys = await listDeveloperKeys(auth.adminClient);

    return json({
      ok: true,
      message: "Developer key created. Copy it now. It will not be shown again.",
      key,
      plainKey,
      keys,
    });
  } catch (error) {
    if (auth?.ok && auth?.adminClient) {
      await writeActivityLog(auth.adminClient, request, {
        ...buildActorPayload(auth),
        action_type: "developer_key_create_failed",
        action_label: "Developer Key Create Failed",
        area: "Developer API Keys",
        target_type: "developer_api_key",
        target_label: name || "Developer key",
        status: "failed",
        description: error instanceof Error ? error.message : "Unknown server error.",
        is_sensitive: true,
      });
    }

    return errorResponse(error);
  }
}

async function revoke(request, id) {
  let auth = null;

  try {
    auth = await requireMasterAdmin(request);
    if (!auth.ok) return auth.response;

    const key = await revokeDeveloperKey(auth.adminClient, id);

    await writeActivityLog(auth.adminClient, request, {
      ...buildActorPayload(auth),
      action_type: "developer_key_revoked",
      action_label: "Developer Key Revoked",
      area: "Developer API Keys",
      target_type: "developer_api_key",
      target_id: key.id,
      target_label: key.name,
      status: "success",
      description: "A developer API key was revoked from Admin.",
      is_sensitive: true,
      safe_after: { prefix: key.prefix, revoked_at: key.revoked_at },
    });

    const keys = await listDeveloperKeys(auth.adminClient);
    return json({ ok: true, message: "Developer key revoked.", keys });
  } catch (error) {
    if (auth?.ok && auth?.adminClient) {
      await writeActivityLog(auth.adminClient, request, {
        ...buildActorPayload(auth),
        action_type: "developer_key_revoke_failed",
        action_label: "Developer Key Revoke Failed",
        area: "Developer API Keys",
        target_type: "developer_api_key",
        target_id: normalizeText(id) || null,
        status: "failed",
        description: error instanceof Error ? error.message : "Unknown server error.",
        is_sensitive: true,
      });
    }

    return errorResponse(error);
  }
}

export async function PATCH(request) {
  const body = await request.json().catch(() => ({}));
  return revoke(request, body?.id);
}

export async function DELETE(request) {
  const { searchParams } = new URL(request.url);
  return revoke(request, searchParams.get("id"));
}
