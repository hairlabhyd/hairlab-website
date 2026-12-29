import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { products } from "@/lib/products";
import { getDb } from "@/lib/db";

// Public review submission. Everything lands in a PENDING queue (Review
// table); nothing goes live until the founder approves it in /admin — so
// spam or fake reviews never reach the storefront.

const SubmitSchema = z.object({
  productSlug: z.string().min(1).max(40),
  name: z.string().trim().min(1, "Please add your name").max(40),
  rating: z.number().int().min(1).max(5),
  text: z
    .string()
    .trim()
    .max(600, "Please keep it under 600 characters")
    .optional()
    .or(z.literal("")),
  // Optional: the phone used at checkout. If it matches a paid order for
  // this product, the review gets a "Verified buyer" badge.
  phone: z.string().trim().max(20).optional().or(z.literal("")),
  // Honeypot — humans never see this field; bots fill it and get dropped.
  website: z.string().optional(),
});

// Same normalisation as the WhatsApp lib: 9876543210 / +91… / 09… → 91XXXXXXXXXX
function normalizePhone(phone: string): string | null {
  let digits = (phone || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10) digits = "91" + digits;
  else if (digits.length === 11 && digits.startsWith("0"))
    digits = "91" + digits.slice(1);
  if (digits.length !== 12 || !digits.startsWith("91")) return null;
  return digits;
}

// Best-effort per-instance rate limit (serverless instances are recycled
// often; this stops burst spam, the founder approval stops the rest).
const submissionTimes = new Map<string, number[]>();
const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
const MAX_PER_WINDOW = 5;

function rateLimited(key: string): boolean {
  const now = Date.now();
  const times = (submissionTimes.get(key) || []).filter(
    (t) => now - t < WINDOW_MS
  );
  if (times.length >= MAX_PER_WINDOW) {
    submissionTimes.set(key, times);
    return true;
  }
  times.push(now);
  submissionTimes.set(key, times);
  return false;
}

export async function POST(req: NextRequest) {
  try {
    const parsed = SubmitSchema.safeParse(await req.json());
    if (!parsed.success) {
      const msg =
        parsed.error.issues[0]?.message || "Please check the form and retry.";
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const { productSlug, name, rating, text, phone, website } = parsed.data;

    // Honeypot triggered → pretend success so the bot moves on.
    if (website && website.length > 0) {
      return NextResponse.json({ ok: true });
    }

    // The product must exist in the live catalog.
    if (!products.find((p) => p.slug === productSlug)) {
      return NextResponse.json({ error: "Unknown product" }, { status: 400 });
    }

    const ip =
      req.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "anon";
    if (rateLimited(`${ip}:${productSlug}`)) {
      return NextResponse.json(
        { error: "Too many reviews from this device — please try later." },
        { status: 429 }
      );
    }

    // Verified-buyer check: phone matches a genuinely-paid order
    // (verified payment or later fulfilment stage — NOT a mere
    // payment claim) that contains this product.
    let verified = false;
    const normalized = phone ? normalizePhone(phone) : null;
    if (normalized) {
      try {
        const db = await getDb();
        const matchingOrders = await db.order.findMany({
          where: {
            customerPhone: { contains: normalized.slice(2) },
            status: {
              in: [
                "PAID",
                "CONFIRMED",
                "PREPARING",
                "PACKED",
                "SHIPPED",
                "DELIVERED",
              ],
            },
          },
          include: { items: true },
        });
        verified = matchingOrders.some((o) =>
          o.items.some((it) => it.productId === productSlug)
        );
      } catch {
        // Order lookup is a bonus, never a blocker.
      }
    }

    const db = await getDb();
    const id = `r${Date.now().toString(36)}${Math.random()
      .toString(36)
      .slice(2, 7)}`;
    await db.review.create({
      data: {
        id,
        productSlug,
        name,
        rating,
        text: text && text.length > 0 ? text : null,
        verified,
      },
    });

    return NextResponse.json({
      ok: true,
      message:
        "Thank you! Your review will appear after a quick check by us 🍃",
    });
  } catch (e) {
    console.error("❌ POST /api/reviews error:", e);
    return NextResponse.json(
      { error: "Could not save your review — please try again." },
      { status: 500 }
    );
  }
}

export const runtime = "nodejs";
