// ─────────────────────────────────────────────────────────────────
// CUSTOMER SESSIONS — HMAC-signed HttpOnly cookie. No server-side
// session table needed: the cookie itself carries the customer's
// email (the account key) plus the profile used for checkout
// prefill, and is signed so it can't be forged or tampered with.
//
// Login = email OTP (see /api/auth/send-otp + verify-otp). No
// passwords anywhere. Sessions last 30 days and survive serverless
// instance recycling because verification is stateless.
//
// Recommended (optional) env var: SESSION_SECRET. Falls back to a
// value derived from the admin passcode (see @/lib/admin-auth) —
// but set SESSION_SECRET in Vercel for the strongest setup.
// ─────────────────────────────────────────────────────────────────

import crypto from "crypto";
import { cookies } from "next/headers";
import { adminPasscode } from "./admin-auth";

export const SESSION_COOKIE = "hl_session";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days

export interface CustomerSession {
  email: string; // account key (lowercased)
  name: string; // last used at checkout
  phone: string; // last used at checkout
  iat: number; // issued at (ms)
}

function sessionSecret(): string {
  return (
    process.env.SESSION_SECRET ||
    `hl_${adminPasscode()}_session_signing_key`
  );
}

function sign(payload: string): string {
  return crypto
    .createHmac("sha256", sessionSecret())
    .update(payload)
    .digest("base64url");
}

export function serializeSession(s: CustomerSession): string {
  const payload = Buffer.from(JSON.stringify(s), "utf8").toString(
    "base64url"
  );
  return `${payload}.${sign(payload)}`;
}

export function parseSession(token: string | undefined | null): CustomerSession | null {
  if (!token || !token.includes(".")) return null;
  const [payload, sig] = token.split(".");
  if (!payload || !sig) return null;
  const expected = sign(payload);
  try {
    if (
      !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))
    ) {
      return null;
    }
  } catch {
    return false as any; // length mismatch — invalid
  }
  try {
    const s = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
    if (!s?.email || typeof s.iat !== "number") return null;
    if (Date.now() - s.iat > SESSION_TTL_MS) return null; // expired
    return {
      email: String(s.email).toLowerCase(),
      name: String(s.name || ""),
      phone: String(s.phone || ""),
      iat: s.iat,
    };
  } catch {
    return null;
  }
}

// Read the current session inside a route handler / server component.
export async function getSession(): Promise<CustomerSession | null> {
  const jar = await cookies();
  return parseSession(jar.get(SESSION_COOKIE)?.value);
}

// Write the session cookie on a NextResponse (login / profile update).
export function sessionCookieOptions(maxAgeSeconds = SESSION_TTL_MS / 1000) {
  return {
    httpOnly: true as const,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: maxAgeSeconds,
  };
}

// Cookie-clearing options for logout.
export function logoutCookieOptions() {
  return {
    httpOnly: true as const,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax" as const,
    path: "/",
    maxAge: 0,
  };
}
