import { NextRequest, NextResponse } from "next/server";
import { updateOrder, getOrder, claimOrderPaid } from "@/lib/orders";
import { sendOrderNotifications } from "@/lib/notifications";
import { notifyCustomerWhatsApp } from "@/lib/whatsapp";
import { z } from "zod";

const VerifySchema = z.object({
  orderId: z.string(),
  razorpayOrderId: z.string().nullable(),
  razorpayPaymentId: z.string().nullable(),
  razorpaySignature: z.string().nullable(),
  paymentMethod: z.enum(["online", "cod", "upi"]).default("online"),
  // UTR (transaction reference) for manual UPI payments — entered by customer
  // after paying in their UPI app. Used by founder to verify payment before shipping.
  utr: z.string().optional(),
});

// GET handler — for Razorpay redirect callback
// Razorpay redirects here after payment with query params:
// ?razorpay_payment_id=xxx&razorpay_order_id=xxx&razorpay_signature=xxx
export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const razorpay_payment_id = url.searchParams.get("razorpay_payment_id");
    const razorpay_order_id = url.searchParams.get("razorpay_order_id");
    const razorpay_signature = url.searchParams.get("razorpay_signature");
    const order_id = url.searchParams.get("order_id");

    // If no payment params — redirect to home
    if (!razorpay_payment_id || !razorpay_order_id) {
      return NextResponse.redirect("https://www.hairlab.one");
    }

    // Verify the payment signature
    const crypto = await import("crypto");
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
      .update(`${razorpay_order_id}|${razorpay_payment_id}`)
      .digest("hex");

    if (expectedSignature !== razorpay_signature) {
      // Payment failed verification
      return NextResponse.redirect("https://www.hairlab.one?payment=failed");
    }

    // Resolve the internal order. The callback_url carries our order_id;
    // fall back to looking it up by the Razorpay order id.
    let internalOrderId = order_id;

    if (internalOrderId) {
      const internalOrder = await getOrder(internalOrderId);
      if (internalOrder) {
        // Atomic claim: the Razorpay webhook races this redirect —
        // whoever claims first confirms, the loser no-ops. Guarantees
        // exactly one set of notifications (Telegram/email/WhatsApp).
        const claimed = await claimOrderPaid(internalOrderId, {
          razorpayOrderId: razorpay_order_id,
          razorpayPaymentId: razorpay_payment_id,
          razorpaySignature: razorpay_signature,
        });

        if (claimed) {
          const updated = await getOrder(internalOrderId);
          await sendOrderNotifications(updated || internalOrder);
          // Real-time customer WhatsApp: payment verified, order confirmed
          await notifyCustomerWhatsApp(updated || internalOrder, "confirmed");
        }
      }
    }

    // Redirect to order confirmation page
    return NextResponse.redirect(
      `https://www.hairlab.one/order-confirmation?id=${internalOrderId || ""}`
    );
  } catch (e: any) {
    console.error("❌ GET /api/checkout/verify error:", e);
    return NextResponse.redirect("https://www.hairlab.one?payment=error");
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = VerifySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { error: "Invalid verification payload" },
        { status: 400 }
      );
    }

    const data = parsed.data;

    // Look up our internal order
    const internalOrder = await getOrder(data.orderId);
    if (!internalOrder) {
      return NextResponse.json(
        { error: "Order not found" },
        { status: 404 }
      );
    }

    // COD orders — mark as "PENDING_PAYMENT" (paid on delivery)
    if (data.paymentMethod === "cod" || data.razorpayOrderId?.startsWith("cod_")) {
      const updated = await updateOrder(data.orderId, {
        razorpayOrderId: data.razorpayOrderId,
        razorpayPaymentId: null,
        razorpaySignature: null,
        status: "PAID",
        paymentMethod: "cod",
      });

      // Send notifications (email + WhatsApp + Telegram — whichever are configured)
      const notifResults = await sendOrderNotifications(updated || internalOrder);
      console.log("📱 COD order notifications:", notifResults);
      // Real-time customer WhatsApp: order confirmed, pay on delivery
      await notifyCustomerWhatsApp(updated || internalOrder, "confirmed_cod");

      return NextResponse.json({
        success: true,
        orderId: data.orderId,
        status: "CONFIRMED",
        cod: true,
        message: "Order confirmed. Pay on delivery.",
        notifications: notifResults,
      });
    }

    // Manual UPI orders — Blinkit/PhonePe flow. The customer taps
    // "I've Paid" after paying in their UPI app, and the order flips to
    // PAID ("completed") instantly — no founder gate in the customer's
    // path. The founder's veto lives in /admin/orders ("Not paid" ->
    // FAILED + payment-issue WhatsApp), and the Telegram ping shows every
    // claim with amount + name for a 5-second bank-app cross-check.
    if (data.paymentMethod === "upi") {
      const updated = await updateOrder(data.orderId, {
        razorpayOrderId: null,
        razorpayPaymentId: null,
        razorpaySignature: null,
        status: "PAID",
        paymentMethod: "upi",
        utr: data.utr || undefined,
      });

      const notifResults = await sendOrderNotifications(updated || internalOrder);
      console.log("📱 UPI order notifications:", notifResults);
      // Real-time customer WhatsApp: payment received, order completed
      await notifyCustomerWhatsApp(updated || internalOrder, "confirmed");

      return NextResponse.json({
        success: true,
        orderId: data.orderId,
        status: "PAID",
        upi: true,
        utr: data.utr || null,
        message: "Payment received. Order completed.",
        notifications: notifResults,
      });
    }

    // Demo mode (no real Razorpay keys)
    if (data.razorpayOrderId?.startsWith("demo_")) {
      const updated = await updateOrder(data.orderId, {
        razorpayOrderId: data.razorpayOrderId,
        razorpayPaymentId: data.razorpayPaymentId,
        razorpaySignature: data.razorpaySignature,
        status: "PAID",
        paymentMethod: "online",
      });

      const notifResults = await sendOrderNotifications(updated || internalOrder);
      console.log("📱 Demo order notifications:", notifResults);

      return NextResponse.json({
        success: true,
        orderId: data.orderId,
        status: "PAID",
        demo: true,
        notifications: notifResults,
      });
    }

    // Real mode: verify signature
    if (!data.razorpayOrderId || !data.razorpayPaymentId || !data.razorpaySignature) {
      return NextResponse.json(
        { error: "Missing Razorpay payment fields" },
        { status: 400 }
      );
    }

    // Idempotency: the Razorpay webhook may have already marked this
    // order PAID (webhook and this browser-redirect race each other).
    // Never double-confirm or double-notify.
    if (
      internalOrder.status === "PAID" ||
      internalOrder.status === "CONFIRMED" ||
      internalOrder.status === "SHIPPED"
    ) {
      return NextResponse.json({
        success: true,
        orderId: data.orderId,
        status: internalOrder.status,
        idempotent: true,
      });
    }

    const crypto = await import("crypto");
    const expectedSignature = crypto
      .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
      .update(`${data.razorpayOrderId}|${data.razorpayPaymentId}`)
      .digest("hex");

    if (expectedSignature !== data.razorpaySignature) {
      await updateOrder(data.orderId, { status: "FAILED" });
      return NextResponse.json(
        { error: "Payment signature verification failed" },
        { status: 400 }
      );
    }

    // Atomic claim — the Razorpay webhook races this redirect. Whoever
    // claims first confirms; the loser returns idempotent, so exactly
    // one "confirmed" WhatsApp + one notification set ever fires.
    const claimed = await claimOrderPaid(data.orderId, {
      razorpayOrderId: data.razorpayOrderId,
      razorpayPaymentId: data.razorpayPaymentId,
      razorpaySignature: data.razorpaySignature,
    });

    if (!claimed) {
      return NextResponse.json({
        success: true,
        orderId: data.orderId,
        status: "PAID",
        idempotent: true,
      });
    }

    const updated = await getOrder(data.orderId);

    // Send notifications (email + WhatsApp + Telegram — whichever are configured)
    const notifResults = await sendOrderNotifications(updated || internalOrder);
    console.log("📱 Paid order notifications:", notifResults);
    // Real-time customer WhatsApp: payment verified, order confirmed
    await notifyCustomerWhatsApp(updated || internalOrder, "confirmed");

    return NextResponse.json({
      success: true,
      orderId: data.orderId,
      status: "PAID",
      notifications: notifResults,
    });
  } catch (e: any) {
    console.error("❌ /api/checkout/verify error:", e);
    return NextResponse.json(
      { error: "Could not verify payment", message: e.message },
      { status: 500 }
    );
  }
}
