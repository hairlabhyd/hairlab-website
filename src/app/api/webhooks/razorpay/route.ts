import { NextRequest, NextResponse } from "next/server";
import crypto from "crypto";
import {
  getOrderByRazorpayId,
  updateOrder,
  getOrder,
  claimOrderPaid,
} from "@/lib/orders";
import { sendOrderNotifications } from "@/lib/notifications";
import { notifyCustomerWhatsApp } from "@/lib/whatsapp";

// ─────────────────────────────────────────────────────────────────
// BLINKIT MECHANISM: server-to-server payment webhook.
//
// The browser redirect (/api/checkout/verify) is unreliable — customers
// close tabs, networks drop mid-redirect. This webhook is Razorpay
// calling OUR server the moment money actually lands in the account.
// Order flow with keys configured:
//
//   create razorpay order → checkout modal → customer pays
//     → Razorpay fires payment.captured HERE
//     → HMAC signature verified → order marked PAID
//     → notifications sent → customer's tracking page (polling every
//       10s) flips green "Payment received" automatically.
//
// No human tap. Order confirmed only after money is verified — exactly
// how Blinkit/Swiggy do it.
// ─────────────────────────────────────────────────────────────────

export const runtime = "nodejs";

function verifySignature(rawBody: string, signature: string | null): boolean {
  const secret = process.env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret || !signature) return false;
  const expected = crypto
    .createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected),
      Buffer.from(signature)
    );
  } catch {
    // Length mismatch or malformed header — treat as invalid.
    return false;
  }
}

export async function POST(req: NextRequest) {
  // Razorpay signs the RAW body — read it as text, not parsed JSON.
  const rawBody = await req.text();
  const signature = req.headers.get("x-razorpay-signature");

  if (!verifySignature(rawBody, signature)) {
    console.error("❌ Razorpay webhook: invalid or missing signature");
    return NextResponse.json(
      { error: "Invalid signature" },
      { status: 400 }
    );
  }

  let event: any;
  try {
    event = JSON.parse(rawBody);
  } catch {
    // Signed but unparseable — nothing safe to do; ack so Razorpay
    // doesn't retry a poison payload forever.
    return NextResponse.json({ ok: true, ignored: "unparseable" });
  }

  const eventType: string = event.event || "";
  const payment = event.payload?.payment?.entity;
  const razorpayOrderId: string | undefined =
    payment?.order_id || event.payload?.order?.entity?.id;

  // ── MONEY LANDED: payment.captured (or order.paid, its alias) ──
  if (
    (eventType === "payment.captured" || eventType === "order.paid") &&
    razorpayOrderId
  ) {
    const order = await getOrderByRazorpayId(razorpayOrderId);

    if (!order) {
      // Unknown order id (test pings, deleted orders). Log + ack — a
      // 404 would make Razorpay retry indefinitely.
      console.warn(
        `⚠️ Razorpay webhook ${eventType}: no local order for ${razorpayOrderId}`
      );
      return NextResponse.json({ ok: true, unknown: true });
    }

    // Idempotency: Razorpay retries until it gets a 200, and both
    // payment.captured + order.paid may arrive. Never double-confirm,
    // never double-notify.
    if (
      order.status === "PAID" ||
      order.status === "CONFIRMED" ||
      order.status === "SHIPPED"
    ) {
      return NextResponse.json({ ok: true, idempotent: true });
    }

    // Atomic claim — the browser redirect races this webhook. Exactly one
    // of them wins the CREATED|FAILED -> PAID transition, so exactly one
    // notification set (Telegram/email/WhatsApp) fires.
    const claimed = await claimOrderPaid(order.id, {
      razorpayOrderId: razorpayOrderId,
      razorpayPaymentId: payment?.id || null,
    });

    if (!claimed) {
      return NextResponse.json({ ok: true, idempotent: true });
    }

    const updated = await getOrder(order.id);

    console.log(
      `✅ Razorpay webhook: order ${order.id} PAID (${payment?.id || "no payment id"}) — ₹${(order.amount / 100).toFixed(0)} from ${order.customerName}`
    );

    // Email + Telegram — the founder's "money landed, ship it" ping.
    await sendOrderNotifications(updated || order);
    // Real-time customer WhatsApp: payment verified, order confirmed.
    await notifyCustomerWhatsApp(updated || order, "confirmed");

    return NextResponse.json({ ok: true, status: "PAID" });
  }

  // ── PAYMENT DIED: payment.failed ──
  if (eventType === "payment.failed" && razorpayOrderId) {
    const order = await getOrderByRazorpayId(razorpayOrderId);
    // Only fail orders that never got paid — never clobber a PAID one
    // (customer can retry after a failure on the same order).
    if (order && order.status === "CREATED") {
      await updateOrder(order.id, { status: "FAILED" });
      console.warn(`❌ Razorpay webhook: order ${order.id} payment failed`);
    }
    return NextResponse.json({ ok: true });
  }

  // refunds, settlement events, etc. — ack and ignore.
  return NextResponse.json({ ok: true, ignored: eventType });
}
