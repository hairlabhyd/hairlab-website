import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listAllRatings, deleteRating } from "@/lib/ratings-store";
import { isAdminRequest } from "@/lib/admin-auth";

// ─────────────────────────────────────────────────────────────────
// FOUNDER RATINGS PANEL — view + manage. There is NO approval queue:
// ratings go live the moment customers tap. The founder can look at
// everything and delete an abusive entry if ever needed.
// ─────────────────────────────────────────────────────────────────

export const runtime = "nodejs";

const isAuthorized = isAdminRequest;

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const data = await listAllRatings();
    return NextResponse.json(data);
  } catch (e) {
    console.error("❌ GET /api/admin/ratings error:", e);
    return NextResponse.json({ error: "Could not load ratings" }, { status: 500 });
  }
}

const ActionSchema = z.object({
  action: z.literal("delete"),
  id: z.string().min(3).max(120),
});

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }
  try {
    const parsed = ActionSchema.safeParse(await req.json());
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
    }
    await deleteRating(parsed.data.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    console.error("❌ POST /api/admin/ratings error:", e);
    return NextResponse.json({ error: "Delete failed" }, { status: 500 });
  }
}
