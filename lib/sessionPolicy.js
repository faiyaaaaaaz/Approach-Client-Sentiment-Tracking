// Daily sign-in policy. Pure and edge-safe (no Node imports) so the browser,
// the API middleware and server routes all apply exactly the same rule.
//
// A session is valid for SESSION_MAX_AGE_HOURS after the user actually
// authenticated (Google or owner password). Silent token refreshes do not
// extend it, so every agent must sign in again at least once a day.

const configuredHours = Number(process.env.NEXT_PUBLIC_SESSION_MAX_AGE_HOURS);
export const SESSION_MAX_AGE_HOURS = Number.isFinite(configuredHours) && configuredHours >= 1 && configuredHours <= 168 ? configuredHours : 24;
export const SESSION_MAX_AGE_MS = SESSION_MAX_AGE_HOURS * 3600000;
export const SESSION_EXPIRED_MESSAGE = "For security, you are signed out every day. Please sign in again to continue.";

function decodeBase64Url(value) {
  const normalized = String(value || "").replace(/-/g, "+").replace(/_/g, "/");
  const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
  if (typeof atob === "function") {
    const binary = atob(padded);
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    return new TextDecoder().decode(bytes);
  }
  return Buffer.from(padded, "base64").toString("utf8");
}

export function readJwtClaims(token) {
  try {
    const parts = String(token || "").split(".");
    if (parts.length !== 3) return null;
    return JSON.parse(decodeBase64Url(parts[1]));
  } catch (_error) {
    return null;
  }
}

// Epoch milliseconds of the user's most recent real authentication, or null
// when it cannot be determined (the policy then fails open; it never locks
// anyone out because of a missing claim).
export function authenticatedAtMs(token, lastSignInAt) {
  const candidates = [];
  const claims = readJwtClaims(token);
  if (claims && Array.isArray(claims.amr)) {
    for (const entry of claims.amr) {
      const seconds = Number(entry?.timestamp);
      if (Number.isFinite(seconds) && seconds > 1e9) candidates.push(seconds * 1000);
    }
  }
  const lastSignIn = lastSignInAt ? new Date(lastSignInAt).getTime() : NaN;
  if (Number.isFinite(lastSignIn)) candidates.push(lastSignIn);
  return candidates.length ? Math.max(...candidates) : null;
}

export function isSessionExpired(token, lastSignInAt, now = Date.now()) {
  const authenticatedAt = authenticatedAtMs(token, lastSignInAt);
  if (authenticatedAt === null) return false;
  return now - authenticatedAt > SESSION_MAX_AGE_MS;
}
