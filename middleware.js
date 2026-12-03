import { NextResponse } from "next/server";
import { isSessionExpired, SESSION_EXPIRED_MESSAGE } from "./lib/sessionPolicy";

// Enforces the daily sign-in rule on every signed-in API call. Only user
// session tokens (JWTs) are checked: the automatic audit worker secret and
// developer keys are not JWTs and pass straight through to their own checks.
// Each route still verifies the token's signature with Supabase.
export function middleware(request) {
  const header = request.headers.get("authorization") || "";
  const token = header.replace(/^Bearer\s+/i, "").trim();
  if (token.split(".").length === 3 && isSessionExpired(token, null)) {
    return NextResponse.json(
      { ok: false, code: "session_expired", error: SESSION_EXPIRED_MESSAGE },
      { status: 401, headers: { "Cache-Control": "no-store" } }
    );
  }
  return NextResponse.next();
}

export const config = { matcher: ["/api/:path*"] };
