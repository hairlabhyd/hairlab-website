import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getUpiId,
  getUpiIdSource,
  getWhatsAppConfig,
  setSetting,
  SETTING_KEYS,
} from "@/lib/settings";
import { isAdminRequest } from "@/lib/admin-auth";
import { usingPostgres } from "@/lib/db";
import { ratingsDurableConfigured } from "@/lib/ratings-store";

// Founder-only settings: read the system status AND save settings from the
// /admin panel — no Vercel dashboard needed. The founder pastes the WhatsApp
// token in a form; env vars, when present, still take priority.
const isAuthorized = isAdminRequest;

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const [upiId, upiSource, whatsapp] = await Promise.all([
    getUpiId(),
    getUpiIdSource(),
    getWhatsAppConfig(),
  ]);

  return NextResponse.json({
    // ── STORAGE (business records) ──
    // postgres = the permanent hosted database (orders, ratings,
    // customers, settings, OTPs, notification logs all survive
    // deployments + instance recycling). sqlite = ephemeral
    // per-instance fallback until the hosted DB is connected.
    storage: {
      mode: usingPostgres() ? "postgres" : "sqlite",
      durable: usingPostgres(),
    },
    // ── SESSIONS ──
    session: {
      // When false, session cookies are signed with a key derived
      // from the admin passcode (works, but setting SESSION_SECRET
      // in Vercel is the strongest setup).
      secretConfigured: Boolean(process.env.SESSION_SECRET),
    },
    // ── INTEGRATIONS ──
    // Customer payments land here — the single most important light.
    upi: {
      configured: upiSource !== "default",
      vpa: upiId,
      // "default" means nobody ever confirmed the built-in hairlabhyd@okaxis
      // is really the founder's account — the panel shows a warning for it.
      source: upiSource,
    },
    // Founder pings: every "I've Paid" claim, ship action, reject.
    telegram: {
      configured: Boolean(
        process.env.TELEGRAM_BOT_TOKEN && process.env.TELEGRAM_CHAT_ID
      ),
    },
    // Customer-facing order updates from the business number (Meta Cloud API).
    whatsapp: {
      configured: Boolean(whatsapp.token && whatsapp.phoneNumberId),
      hasToken: Boolean(whatsapp.token),
      hasPhoneNumberId: Boolean(whatsapp.phoneNumberId),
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
    // Star ratings storage.
    ratings: {
      durable: usingPostgres() || ratingsDurableConfigured(),
    },
  });
}

const SaveSchema = z.object({
  upiId: z
    .string()
    .trim()
    .regex(/^[a-zA-Z0-9.\-_@]{2,64}$/, "Enter a valid UPI ID like name@bank")
    .optional(),
  whatsappToken: z
    .string()
    .trim()
    .min(20, "That token looks too short")
    .optional(),
});

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await req.json().catch(() => ({}));
  const parsed = SaveSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid input" },
      { status: 400 }
    );
  }

  try {
    if (parsed.data.upiId) {
      await setSetting(SETTING_KEYS.upiId, parsed.data.upiId.toLowerCase());
    }
    if (parsed.data.whatsappToken) {
      await setSetting(SETTING_KEYS.whatsappToken, parsed.data.whatsappToken);
    }
    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json(
      { error: e?.message || "Could not save settings" },
      { status: 500 }
    );
  }
}
