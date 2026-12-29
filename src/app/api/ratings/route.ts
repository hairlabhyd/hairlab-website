import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  getRatingSummaries,
  saveRating,
  getMyRating,
  isValidSlug,
} from "@/lib/ratings-store";
import { rateLimited, clientIp } from "@/lib/rate-limit";

// ─────────────────────────────────────────────────────────────────
// PUBLIC RATINGS API — the fully automatic star system.
//
//   GET  /api/ratings?slugs=mane,neelam[&deviceId=<uuid>]
//        → { ratings: { mane: {average, count, distribution}, … },
//            mine: { mane: 4 } }        (mine only with deviceId)
//
//   POST /api/ratings  { slug, rating, deviceId }
//        → instant upsert; one rating per device per product; the
//          same device may update its own rating any time. No text,
//          no submit step, no approval — the customer taps a star and
//          it is saved.
//
// Abuse protection:
//   • deviceId is a client-generated UUID (server-checked format)
//   • 30 rating writes per IP per 10 minutes
//   • a device may change its own rating at most 12 times per product
//     per hour (updatable, but not a spam button)
// ─────────────────────────────────────────────────────────────────

export const runtime = "nodejs";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LOOSE_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const slugsParam = url.searchParams.get("slugs") || "";
    const deviceId = url.searchParams.get("deviceId") || "";
    const slugs = slugsParam
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 12);

    if (slugs.length === 0) {
      return NextResponse.json({ ratings: {}, mine: {} });
    }

    const summaries = await getRatingSummaries(slugs);

    let mine: Record<string, number> = {};
    if (deviceId && (UUID_RE.test(deviceId) || LOOSE_ID_RE.test(deviceId))) {
      mine = {};
      for (const slug of slugs) {
        const r = await getMyRating(slug, deviceId);
        if (r) mine[slug] = r;
      }
    }

    return NextResponse.json(
      { ratings: summaries, mine },
      { headers: { "Cache-Control": "no-store" } }
    );
  } catch (e) {
    console.error("❌ GET /api/ratings error:", e);
    return NextResponse.json({ error: "Could not load ratings" }, { status: 500 });
  }
}

const SaveSchema = z.object({
  slug: z.string().min(1).max(40),
  rating: z.number().int().min(1).max(5),
  deviceId: z.string().regex(UUID_RE).or(z.string().regex(LOOSE_ID_RE)),
});

// Per-device update frequency: max 12 changes / product / hour.
const deviceUpdateTimes = new Map<string, number[]>();

export async function POST(req: NextRequest) {
  try {
    const parsed = SaveSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid rating" }, { status: 400 });
    }
    const { slug, rating, deviceId } = parsed.data;

    if (!isValidSlug(slug)) {
      return NextResponse.json({ error: "Unknown product" }, { status: 400 });
    }

    // IP burst limit.
    const ip = clientIp(req);
    if (rateLimited(`rate:${ip}`, 30, 10 * 60 * 1000)) {
      return NextResponse.json(
        { error: "Too many ratings from this device — try again later." },
        { status: 429 }
      );
    }

    // Device self-update limit (updates allowed, spam not).
    const key = `${slug}:${deviceId}`;
    const now = Date.now();
    const times = (deviceUpdateTimes.get(key) || []).filter(
      (t) => now - t < 60 * 60 * 1000
    );
    if (times.length >= 12) {
      return NextResponse.json(
        { error: "You've changed this rating many times — try again in a while." },
        { status: 429 }
      );
    }
    times.push(now);
    deviceUpdateTimes.set(key, times);

    const result = await saveRating({ slug, rating, deviceId });

    return NextResponse.json({
      ok: true,
      ratings: { [slug]: result.summary },
      mine: { [slug]: result.mine },
    });
  } catch (e) {
    console.error("❌ POST /api/ratings error:", e);
    return NextResponse.json({ error: "Could not save rating" }, { status: 500 });
  }
}
