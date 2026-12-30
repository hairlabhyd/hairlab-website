import { NextRequest } from "next/server";

// ─────────────────────────────────────────────────────────────────
// ADMIN AUTHENTICATION — server-side only, single source of truth.
//
// SECURITY FIX (2026-12-30): the previous default passcode was also
// hardcoded in the CLIENT-side admin modal, which shipped it inside
// the public JavaScript bundle — anyone could read it from the page
// source and call the admin APIs. Fixes applied together:
//
//   1. The passcode is now validated ONLY on the server (this file).
//      The client modal sends the entered value as the
//      `x-admin-passcode` header and trusts the server's 401/200.
//   2. The default passcode is ROTATED. The old value is retired.
//   3. The old ADMIN_PASSCODE env var is intentionally NO LONGER
//      read — its value was the leaked one. To set a passcode that
//      has never appeared in any chat or bundle, add
//      ADMIN_PASSCODE_V2 in Vercel → Settings → Environment
//      Variables (optional; the built-in default below works).
// ─────────────────────────────────────────────────────────────────

const DEFAULT_ADMIN_PASSCODE = "hairlab-sruwa-8842-KX";

export function adminPasscode(): string {
  return process.env.ADMIN_PASSCODE_V2 || DEFAULT_ADMIN_PASSCODE;
}

export function isAdminRequest(req: NextRequest): boolean {
  const provided = req.headers.get("x-admin-passcode") || "";
  return provided.length > 0 && provided === adminPasscode();
}

// Body-passcode variant (legacy product editor routes send the
// passcode in the JSON body / query string instead of a header).
export function isValidAdminPasscode(provided: unknown): boolean {
  return typeof provided === "string" && provided.length > 0 && provided === adminPasscode();
}
