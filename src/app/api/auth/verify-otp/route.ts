import { NextRequest, NextResponse } from "next/server";
import { verifyOtp } from "@/lib/otp";
import { getOrCreateCustomer, touchCustomerProfile } from "@/lib/customers";
import {
  serializeSession,
  sessionCookieOptions,
  SESSION_COOKIE,
} from "@/lib/session";
import { z } from "zod";

// Verify the 6-digit code. On success this LOGS THE CUSTOMER IN:
// a signed HttpOnly session cookie is set (30 days) and the
// customer row is created on first login. Registering and signing
// in are the same action — the email IS the account.
const VerifyOtpSchema = z.object({
  email: z.string().trim().email().max(120),
  code: z.string().trim().length(6),
});

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = VerifyOtpSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Please enter the 6-digit code from your email" },
        { status: 400 }
      );
    }

    const { email, code } = parsed.data;
    const normalized = email.toLowerCase().trim();
    const result = await verifyOtp(normalized, code);

    if (!result.success) {
      return NextResponse.json(
        { success: false, error: result.reason || "Verification failed" },
        { status: 400 }
      );
    }

    // Login succeeded — create the account if new, refresh profile.
    const customer = await getOrCreateCustomer(normalized);

    const token = serializeSession({
      email: normalized,
      name: customer.name || "",
      phone: customer.phone || "",
      iat: Date.now(),
    });

    const res = NextResponse.json({
      success: true,
      message: "Signed in!",
      customer: { email: normalized, name: customer.name, phone: customer.phone },
    });
    res.cookies.set(SESSION_COOKIE, token, sessionCookieOptions());
    return res;
  } catch (e: any) {
    console.error("❌ /api/auth/verify-otp error:", e);
    return NextResponse.json(
      { error: "Could not verify the code. Please try again or resend." },
      { status: 500 }
    );
  }
}
