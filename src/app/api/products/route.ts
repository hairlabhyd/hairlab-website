import { NextRequest, NextResponse } from "next/server";
import { products } from "@/lib/products";
import { z } from "zod";

// GET returns the live catalog for the storefront. Hidden products
// (unlaunched / retired) are stripped for the public; the admin
// product editor passes ?all=1 to see everything.
export async function GET(req: NextRequest) {
  try {
    const showAll =
      req.nextUrl.searchParams.get("all") === "1" &&
      req.headers.get("x-admin-passcode") ===
        (process.env.ADMIN_PASSCODE || "hairlab2026");

    const visible = showAll ? products : products.filter((p) => !p.hidden);
    return NextResponse.json({ products: visible });
  } catch (e) {
    console.error("❌ GET /api/products error:", e);
    return NextResponse.json(
      { error: "Could not fetch products" },
      { status: 500 }
    );
  }
}
