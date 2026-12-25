import { NextRequest, NextResponse } from "next/server";

// Founder-only system status: which integrations are actually wired up.
// The /admin/orders page renders this as a green-lights panel — the
// founder pushes the buttons in Meta/Vercel, refreshes, lights go green.
//
// Returns booleans only (never secret values). The one exception is the
// UPI VPA, which is already shown to every customer inside the payment
// deep link — it's public by design, and surfacing it here lets the
// founder eyeball that payments are going to the RIGHT bank account.
function isAuthorized(req: NextRequest): boolean {
  const provided = req.headers.get("x-admin-passcode") || "";
  const expected =
    process.env.ADMIN_PASSCODE ||
    process.env.NEXT_PUBLIC_ADMIN_PASSCODE ||
    "hairlab2026";
  return provided.length > 0 && provided === expected;
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  return NextResponse.json({
    // Customer payments land here — the single most important light.
    upi: {
      configured: Boolean(process.env.HAIRLAB_UPI_ID),
      vpa: process.env.HAIRLAB_UPI_ID || "hairlabhyd@okaxis (built-in default)",
    },
    // Founder pings: every "I've Paid" claim, ship action, reject.
    telegram: {
      configured: Boolean(
        process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID
      ),
    },
    // Customer-facing order updates from the business number (Meta Cloud API).
    whatsapp: {
      configured: Boolean(
        process.env.WHATSAPP_TOKEN && process.env.WHATSAPP_PHONE_NUMBER_ID
      ),
    },
    // Optional card/wallet path (UPI-first checkout, auto-fallback kept).
    razorpay: {
      configured: Boolean(
        process.env.RAZORPAY_KEY_ID && process.env.RAZORPAY_KEY_SECRET
      ),
      webhookSecret: Boolean(process.env.RAZORPAY_WEBHOOK_SECRET),
    },
    // Order confirmation emails.
    email: {
      configured: Boolean(process.env.EMAIL_USER && process.env.EMAIL_PASS),
    },
  });
}
