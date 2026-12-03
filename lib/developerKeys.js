import crypto from "crypto";
import { createClient } from "@supabase/supabase-js";
import {
  DEFAULT_EXPIRY_DAYS,
  DEVELOPER_SCOPE_KEYS,
  KEY_PREFIX,
  MAX_EXPIRY_DAYS,
  MIN_EXPIRY_DAYS,
  RATE_LIMIT_PER_MINUTE,
} from "./developerApiCatalog";

// Server only. Read-only developer API keys: nxd_<id>_<secret>.
// Only an HMAC-SHA256 digest is stored. The plaintext is returned once at creation.

export const SETUP_MESSAGE =
  "The developer_api_keys table is missing. Run supabase/developer-api-keys.sql in the Supabase SQL Editor, then try again.";

const KEY_PATTERN = new RegExp(`^${KEY_PREFIX}_([a-f0-9]{16})_([a-f0-9]{48})$`);
const SAFE_COLUMNS =
  "id, name, prefix, scopes, owner_email, created_by_email, created_at, expires_at, revoked_at, last_used_at, last_used_path, request_count";

export class DeveloperApiError extends Error {
  constructor(status, message) {
    super(message);
    this.name = "DeveloperApiError";
    this.status = status;
  }
}

function normalizeText(value) {
  return String(value || "").trim();
}

function normalizeEmail(value) {
  return normalizeText(value).toLowerCase();
}

function getEnv(name) {
  const value = process.env[name];
  return typeof value === "string" ? value.trim() : "";
}

export function createServiceClient() {
  const url = getEnv("NEXT_PUBLIC_SUPABASE_URL");
  const serviceKey = getEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!url || !serviceKey) throw new DeveloperApiError(500, "Missing Supabase environment variables.");
  return createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
}

function hmacSecret() {
  const secret = getEnv("API_KEY_ENCRYPTION_SECRET");
  if (secret.length < 32) {
    throw new DeveloperApiError(500, "API_KEY_ENCRYPTION_SECRET must be set to a random value of at least 32 characters.");
  }
  return secret;
}

export function hashKey(plainKey) {
  return crypto.createHmac("sha256", hmacSecret()).update(String(plainKey || ""), "utf8").digest("hex");
}

export function safeEqualHex(a, b) {
  const left = Buffer.from(String(a || ""), "utf8");
  const right = Buffer.from(String(b || ""), "utf8");
  // Hash both sides so lengths always match, then compare in constant time.
  const l = crypto.createHash("sha256").update(left).digest();
  const r = crypto.createHash("sha256").update(right).digest();
  return crypto.timingSafeEqual(l, r) && left.length === right.length;
}

export function isMissingTableError(error) {
  if (!error) return false;
  const code = String(error.code || "");
  const message = String(error.message || "").toLowerCase();
  return (
    code === "42P01" ||
    code === "PGRST205" ||
    message.includes("schema cache") ||
    (message.includes("developer_api_keys") && message.includes("does not exist"))
  );
}

function raise(error, fallback) {
  if (isMissingTableError(error)) throw new DeveloperApiError(503, SETUP_MESSAGE);
  throw new DeveloperApiError(500, error?.message || fallback);
}

export function parseKey(raw) {
  const match = KEY_PATTERN.exec(normalizeText(raw));
  return match ? { id: match[1], secret: match[2] } : null;
}

export function extractKeyFromRequest(request) {
  const auth = request.headers.get("authorization") || "";
  if (/^bearer\s+/i.test(auth)) {
    const token = auth.replace(/^bearer\s+/i, "").trim();
    if (token) return token;
  }
  return normalizeText(request.headers.get("x-api-key"));
}

export function normalizeScopes(input) {
  const list = Array.isArray(input) ? input : [];
  return Array.from(new Set(list.map((item) => normalizeText(item)).filter((item) => DEVELOPER_SCOPE_KEYS.includes(item))));
}

export function normalizeExpiryDays(input) {
  const value = Number(input);
  if (!Number.isFinite(value)) return DEFAULT_EXPIRY_DAYS;
  return Math.min(MAX_EXPIRY_DAYS, Math.max(MIN_EXPIRY_DAYS, Math.floor(value)));
}

export function keyStatus(row, now = Date.now()) {
  if (row?.revoked_at) return "revoked";
  if (row?.expires_at && new Date(row.expires_at).getTime() <= now) return "expired";
  return "active";
}

function toSafeRow(row) {
  return {
    id: row.id,
    name: row.name,
    prefix: row.prefix,
    scopes: Array.isArray(row.scopes) ? row.scopes : [],
    owner_email: row.owner_email || null,
    created_by_email: row.created_by_email || null,
    created_at: row.created_at,
    expires_at: row.expires_at,
    revoked_at: row.revoked_at || null,
    last_used_at: row.last_used_at || null,
    last_used_path: row.last_used_path || null,
    request_count: Number(row.request_count || 0),
    status: keyStatus(row),
  };
}

export async function listDeveloperKeys(adminClient) {
  const { data, error } = await adminClient
    .from("developer_api_keys")
    .select(SAFE_COLUMNS)
    .order("created_at", { ascending: false })
    .limit(500);
  if (error) raise(error, "Could not load developer keys.");
  return (data || []).map(toSafeRow);
}

export async function createDeveloperKey(adminClient, { name, scopes, expiresInDays, actorEmail }) {
  const cleanName = normalizeText(name).slice(0, 80);
  if (!cleanName) throw new DeveloperApiError(400, "Enter a name for the key.");
  const cleanScopes = normalizeScopes(scopes);
  if (!cleanScopes.length) throw new DeveloperApiError(400, "Select at least one scope.");
  const days = normalizeExpiryDays(expiresInDays);

  const id = crypto.randomBytes(8).toString("hex");
  const secret = crypto.randomBytes(24).toString("hex");
  const plainKey = `${KEY_PREFIX}_${id}_${secret}`;
  const keyHash = hashKey(plainKey);
  const now = new Date();
  const expiresAt = new Date(now.getTime() + days * 86400000);

  const row = {
    id,
    name: cleanName,
    prefix: `${KEY_PREFIX}_${id}_${secret.slice(0, 4)}`,
    key_hash: keyHash,
    scopes: cleanScopes,
    owner_email: normalizeEmail(actorEmail) || null,
    created_by_email: normalizeEmail(actorEmail) || null,
    created_at: now.toISOString(),
    expires_at: expiresAt.toISOString(),
  };

  const { data, error } = await adminClient.from("developer_api_keys").insert(row).select(SAFE_COLUMNS).single();
  if (error) raise(error, "Could not create the developer key.");
  return { key: toSafeRow(data), plainKey };
}

export async function revokeDeveloperKey(adminClient, id) {
  const cleanId = normalizeText(id);
  if (!/^[a-f0-9]{16}$/.test(cleanId)) throw new DeveloperApiError(400, "A valid key id is required.");
  const { data: existing, error: readError } = await adminClient
    .from("developer_api_keys")
    .select(SAFE_COLUMNS)
    .eq("id", cleanId)
    .maybeSingle();
  if (readError) raise(readError, "Could not read the developer key.");
  if (!existing) throw new DeveloperApiError(404, "Developer key not found.");
  if (existing.revoked_at) return toSafeRow(existing);

  const { data, error } = await adminClient
    .from("developer_api_keys")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", cleanId)
    .select(SAFE_COLUMNS)
    .single();
  if (error) raise(error, "Could not revoke the developer key.");
  return toSafeRow(data);
}

// ---------- Rate limiting (per server instance; the DB counter is the durable total) ----------

const WINDOW_MS = 60000;
const rateBuckets = new Map();
const failBuckets = new Map();
const MAX_FAILS_PER_WINDOW = 30;

function hit(map, id, limit) {
  const now = Date.now();
  if (map.size > 5000) {
    for (const [bucketId, bucket] of map) if (now - bucket.start >= WINDOW_MS) map.delete(bucketId);
  }
  let bucket = map.get(id);
  if (!bucket || now - bucket.start >= WINDOW_MS) {
    bucket = { start: now, count: 0 };
    map.set(id, bucket);
  }
  bucket.count += 1;
  return {
    allowed: bucket.count <= limit,
    remaining: Math.max(0, limit - bucket.count),
    retryAfter: Math.max(1, Math.ceil((bucket.start + WINDOW_MS - now) / 1000)),
  };
}

function peek(map, id, limit) {
  const bucket = map.get(id);
  return !bucket || Date.now() - bucket.start >= WINDOW_MS || bucket.count < limit;
}

// ---------- Request helpers ----------

function requestMeta(request) {
  const forwardedFor = request.headers.get("x-forwarded-for") || "";
  return {
    ip_address: forwardedFor.split(",")[0]?.trim() || request.headers.get("x-real-ip") || null,
    user_agent: request.headers.get("user-agent") || null,
    request_path: new URL(request.url).pathname,
  };
}

export async function logDeveloperRequest(adminClient, request, key, payload = {}) {
  try {
    const meta = requestMeta(request);
    const failed = payload.status && payload.status !== "success";
    await adminClient.from("system_activity_logs").insert({
      actor_user_id: null,
      actor_email: normalizeEmail(key?.owner_email || key?.created_by_email) || "developer-api",
      actor_name: key?.name ? `Developer key: ${key.name}` : "Developer API",
      actor_role: "developer_api_key",
      action_type: payload.action_type || "developer_api_request",
      action_label: payload.action_label || "Developer API Request",
      area: "Developer API",
      target_type: "developer_api_key",
      target_id: key?.id || null,
      target_label: key?.name || null,
      status: payload.status || "success",
      description: normalizeText(payload.description) || `${request.method} ${meta.request_path}`,
      is_sensitive: false,
      safe_before: {},
      safe_after: {},
      metadata: { ...(payload.metadata || {}), key_prefix: key?.prefix || null, failed: Boolean(failed) },
      request_path: meta.request_path,
      ip_address: meta.ip_address,
      user_agent: meta.user_agent,
      session_id: null,
    });
  } catch (error) {
    console.warn("[developer-api] activity log failed", error);
  }
}

async function touchKey(adminClient, key, path) {
  try {
    const { error } = await adminClient.rpc("touch_developer_api_key", { p_id: key.id, p_path: path });
    if (!error) return;
    await adminClient
      .from("developer_api_keys")
      .update({
        request_count: Number(key.request_count || 0) + 1,
        last_used_at: new Date().toISOString(),
        last_used_path: path.slice(0, 300),
      })
      .eq("id", key.id);
  } catch (error) {
    console.warn("[developer-api] usage update failed", error);
  }
}

/**
 * Authenticate a request. requiredScope "" means any valid key.
 * Returns { ok, status, error, adminClient, key, rate }.
 */
export async function authenticateDeveloperRequest(request, requiredScope = "") {
  const fail = (status, error, extra = {}) => ({ ok: false, status, error, adminClient: null, key: null, ...extra });
  let adminClient = null;
  const meta = requestMeta(request);
  const failId = meta.ip_address || "unknown";

  try {
    if (!peek(failBuckets, failId, MAX_FAILS_PER_WINDOW)) {
      return fail(429, "Too many failed attempts. Wait a minute and try again.", { retryAfter: 60 });
    }

    const rawKey = extractKeyFromRequest(request);
    if (!rawKey) {
      hit(failBuckets, failId, MAX_FAILS_PER_WINDOW);
      return fail(401, "Missing API key. Send Authorization: Bearer nxd_... or x-api-key.");
    }

    const parsed = parseKey(rawKey);
    if (!parsed) {
      hit(failBuckets, failId, MAX_FAILS_PER_WINDOW);
      return fail(401, "Invalid API key.");
    }

    adminClient = createServiceClient();
    const { data: row, error } = await adminClient
      .from("developer_api_keys")
      .select(`${SAFE_COLUMNS}, key_hash`)
      .eq("id", parsed.id)
      .maybeSingle();

    if (error) {
      if (isMissingTableError(error)) return fail(503, SETUP_MESSAGE);
      return fail(500, "Could not verify the API key.");
    }

    // Always run a comparison, even for unknown ids, to keep timing uniform.
    const expected = row?.key_hash || "0".repeat(64);
    const matches = safeEqualHex(hashKey(rawKey), expected);

    if (!row || !matches) {
      hit(failBuckets, failId, MAX_FAILS_PER_WINDOW);
      return fail(401, "Invalid API key.");
    }

    const { key_hash: _omit, ...rest } = row;
    const key = toSafeRow(rest);

    if (key.status === "revoked") {
      await logDeveloperRequest(adminClient, request, key, { status: "failed", action_type: "developer_api_denied", action_label: "Developer API Denied", description: "Request denied: key revoked.", metadata: { reason: "revoked" } });
      return fail(401, "This API key was revoked.", { adminClient, key });
    }
    if (key.status === "expired") {
      await logDeveloperRequest(adminClient, request, key, { status: "failed", action_type: "developer_api_denied", action_label: "Developer API Denied", description: "Request denied: key expired.", metadata: { reason: "expired" } });
      return fail(401, "This API key has expired.", { adminClient, key });
    }
    if (requiredScope && !key.scopes.includes(requiredScope)) {
      await logDeveloperRequest(adminClient, request, key, { status: "failed", action_type: "developer_api_denied", action_label: "Developer API Denied", description: `Request denied: missing scope ${requiredScope}.`, metadata: { reason: "missing_scope", required_scope: requiredScope } });
      return fail(403, `This API key does not have the ${requiredScope} scope.`, { adminClient, key });
    }

    const rate = hit(rateBuckets, key.id, RATE_LIMIT_PER_MINUTE);
    if (!rate.allowed) {
      await logDeveloperRequest(adminClient, request, key, { status: "failed", action_type: "developer_api_denied", action_label: "Developer API Denied", description: "Request denied: rate limit exceeded.", metadata: { reason: "rate_limited" } });
      return fail(429, `Rate limit of ${RATE_LIMIT_PER_MINUTE} requests per minute exceeded.`, { adminClient, key, retryAfter: rate.retryAfter });
    }

    await touchKey(adminClient, row, meta.request_path);

    return { ok: true, status: 200, error: "", adminClient, key, rate };
  } catch (error) {
    if (error instanceof DeveloperApiError) return fail(error.status, error.message);
    return fail(500, "Could not verify the API key.");
  }
}

// ---------- Endpoint wrapper ----------

function jsonResponse(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store", ...headers },
  });
}

/**
 * Wrap a read-only handler. Handler receives { request, adminClient, key, params, routeParams }
 * and returns a plain object that is merged into { ok: true, ... }.
 */
export function developerEndpoint(requiredScope, handler) {
  return async function route(request, routeContext) {
    const started = Date.now();
    const auth = await authenticateDeveloperRequest(request, requiredScope);

    if (!auth.ok) {
      const headers = auth.retryAfter ? { "Retry-After": String(auth.retryAfter) } : {};
      return jsonResponse({ ok: false, error: auth.error }, auth.status, headers);
    }

    const { adminClient, key, rate } = auth;
    const url = new URL(request.url);
    const rateHeaders = {
      "X-RateLimit-Limit": String(RATE_LIMIT_PER_MINUTE),
      "X-RateLimit-Remaining": String(rate?.remaining ?? 0),
    };

    try {
      const routeParams = routeContext?.params ? await routeContext.params : {};
      const data = await handler({ request, adminClient, key, params: url.searchParams, routeParams });
      await logDeveloperRequest(adminClient, request, key, {
        status: "success",
        metadata: { scope: requiredScope || "any", status_code: 200, duration_ms: Date.now() - started, query_keys: Array.from(url.searchParams.keys()).slice(0, 20) },
      });
      return jsonResponse({ ok: true, ...data }, 200, rateHeaders);
    } catch (error) {
      const status = error instanceof DeveloperApiError ? error.status : 500;
      const message = error instanceof Error ? error.message : "Unknown server error.";
      await logDeveloperRequest(adminClient, request, key, {
        status: "failed",
        description: `${request.method} ${url.pathname} failed: ${message}`.slice(0, 500),
        metadata: { scope: requiredScope || "any", status_code: status, duration_ms: Date.now() - started },
      });
      return jsonResponse({ ok: false, error: message }, status, rateHeaders);
    }
  };
}

// ---------- Query helpers shared by endpoints ----------

export function readLimit(params, fallback, max) {
  const value = Math.floor(Number(params.get("limit")));
  if (!Number.isFinite(value) || value < 1) return fallback;
  return Math.min(max, value);
}

export function readPage(params) {
  const value = Math.floor(Number(params.get("page")));
  return Number.isFinite(value) && value > 0 ? Math.min(value, 100000) : 0;
}

export function readDate(params, name, endOfDay = false) {
  const raw = normalizeText(params.get(name));
  if (!raw) return "";
  const date = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? new Date(`${raw}T${endOfDay ? "23:59:59.999" : "00:00:00.000"}Z`) : new Date(raw);
  if (Number.isNaN(date.getTime())) throw new DeveloperApiError(400, `Invalid date for ${name}. Use YYYY-MM-DD or an ISO timestamp.`);
  return date.toISOString();
}

// Removes characters that have meaning inside PostgREST or() filters and ilike patterns.
export function cleanSearch(value) {
  return normalizeText(value).replace(/[,()%*\\"'`:;]/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
}

export function textParam(params, name, max = 120) {
  return normalizeText(params.get(name)).slice(0, max);
}

export function must(result, label) {
  if (result?.error) throw new DeveloperApiError(500, `${label}: ${result.error.message || "query failed"}`);
  return result?.data;
}

export async function countRows(adminClient, table) {
  try {
    const { count, error } = await adminClient.from(table).select("id", { count: "exact", head: true });
    if (error) return null;
    return Number.isFinite(count) ? count : null;
  } catch {
    return null;
  }
}

export function omitKeys(row, keys) {
  if (!row || typeof row !== "object") return row;
  const copy = { ...row };
  for (const key of keys) delete copy[key];
  return copy;
}
