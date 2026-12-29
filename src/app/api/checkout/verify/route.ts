import { NextRequest, NextResponse } from "next/server";
import {
  updateOrder,
  getOrderDurable,
  getOrderByRazorpayIdDurable,
  claimOrderPaid,
  claimOrderPaymentSubmitted,
} from "@/lib/orders";
import { notifyFounder, notifyCustomer } from "@/lib/notify";
import {
  expectedPaymentSignature,
  verifyPaymentWithApi,
} from "@/lib/razorpay";
import { z } from "zod";

// ─────────────────────────────────────────────────────────────────
// PAYMENT VERIFICATION — Razorpay is the primary gateway.
//
// "online" (Razorpay Standard Checkout): an order is marked PAID
// only after BOTH checks pass:
//   1. HMAC-SHA256 signature over "order_id|payment_id" (Razorpay's
//      cryptographic proof — cannot be forged without the key secret)
//   2. Server-side PAYMENT STATUS verification against the Razorpay
//      API: the payment exists, belongs to THIS order, is captured
//      and matches the exact order amount.
// The webhook (/api/webhooks/razorpay) races this handler and applies
// the same rules — whoever verifies first claims, the loser no-ops,
// so notifications fire exactly once.
//
// "upi" (legacy manual flow, no longer offered in the shop UI): the
// customer's UTR reference moves the order to PENDING_CONFIRMATION —
// NEVER to PAID. Only the founder's verification in /admin/orders
// confirms it.
// ─────────────────────────────────────────────────────────────────

const VerifySchema = z.object({
  orderId: z.string().min(1),
  razorpayOrderId: z.string().nullable(),
  razorpayPaymentId: z.string().nullable(),
  razorpaySignature: z.string().nullable(),
  paymentMethod: z.enum(["online", "cod", "upi"]).default("upi"),
  // UTR / UPI transaction reference — required for manual UPI claims.
  utr: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9]{6,30}$/, {
      message:
        "Enter the UPI reference number (UTR) from your payment app — 6 to 30 letters/digits.",
    })
    .optional(),
});

export const maxDuration = 30;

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

    if (!razorpay_payment_id || !razorpay_order_id) {
      return NextResponse.redirect("https://www.hairlab.one");
    }

    // Verify the payment signature
    const expectedSignature = expectedPaymentSignature(
      razorpay_order_id,
      razorpay_payment_id
    );

    if (expectedSignature !== razorpay_signature) {
      // Signature mismatch → never mark paid. Land the customer on
      // their ORDER page (which explains the state and offers retry)
      // when we know the order, instead of a homepage param nothing
      // reads. The homepage fallback still carries ?payment=failed,
      // which <CheckoutRecovery/> now explains with a toast.
      return NextResponse.redirect(
        order_id
          ? `https://www.hairlab.one/order-confirmation?id=${encodeURIComponent(order_id)}&payment=failed`
          : "https://www.hairlab.one?payment=failed"
      );
    }

    let internalOrderId = order_id;

    // ── LAG-FREE LOOKUP (live incident 2026-12-29) ──
    // Razorpay's LIST endpoint (filter by receipt) replicates with a
    // short delay — a just-created order can be invisible to it for
    // up to ~40s. Fetching the order BY ITS RAZORPAY ID is immediate.
    // The redirect carries the Razorpay order id, so prefer it.
    let internalOrder = internalOrderId ? await getOrderDurable(internalOrderId) : undefined;
    if (!internalOrder && razorpay_order_id) {
      internalOrder = await getOrderByRazorpayIdDurable(razorpay_order_id);
      if (internalOrder) internalOrderId = internalOrder.id;
    }

    if (internalOrder) {
      {
        // Atomic claim: the Razorpay webhook races this redirect —
        // whoever claims first confirms, the loser no-ops.
        const claimed = await claimOrderPaid(internalOrder.id, {
          razorpayOrderId: razorpay_order_id,
          razorpayPaymentId: razorpay_payment_id,
          razorpaySignature: razorpay_signature,
        });

        if (claimed) {
          const updated = await getOrderDurable(internalOrder.id);
          const final = updated || internalOrder;
          // Capped — the customer is waiting on this redirect; the
          // notification itself is best-effort and logged.
          await Promise.race([
            notifyCustomer(final, "payment_received"),
            new Promise((r) => setTimeout(r, 5000)),
          ]).catch(() => {});
        }
      }
    }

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
      const msg = parsed.error.issues[0]?.message || "Invalid verification payload";
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const data = parsed.data;
    // Durable lookup — LAG-FREE first: the browser sends the Razorpay
    // order id, and fetching THAT directly is immediate. (The
    // receipt-list fallback can miss an order created seconds ago —
    // Razorpay's list API replicates with a short delay — which used
    // to break verification exactly when customers paid fastest.)
    // This request may also land on a DIFFERENT serverless instance
    // than the one that created the order.
    let internalOrder: Awaited<ReturnType<typeof getOrderDurable>>;
    internalOrder = undefined;
    if (data.razorpayOrderId && !data.razorpayOrderId.startsWith("cod_")) {
      internalOrder = await getOrderByRazorpayIdDurable(data.razorpayOrderId);
    }
    if (!internalOrder) {
      internalOrder = await getOrderDurable(data.orderId);
    }
    if (!internalOrder) {
      // One retry after a beat — list replication + instance rotation
      // races both settle within a second or two.
      await new Promise((r) => setTimeout(r, 1200));
      internalOrder =
        (data.razorpayOrderId
          ? await getOrderByRazorpayIdDurable(data.razorpayOrderId)
          : undefined) || (await getOrderDurable(data.orderId));
    }
    if (!internalOrder) {
      return NextResponse.json({ error: "Order not found" }, { status: 404 });
    }
    // The claim must target the order we actually resolved.
    data.orderId = internalOrder.id;

    // ── Manual UPI: UTR claim → PENDING_CONFIRMATION (NOT paid!) ──
    // The founder verifies the credit in their UPI app and confirms
    // in /admin/orders. Only that confirmation marks the order PAID.
    if (data.paymentMethod === "upi") {
      if (!data.utr) {
        return NextResponse.json(
          {
            error:
              "Please enter your UPI reference number (UTR) so we can verify your payment.",
          },
          { status: 400 }
        );
      }

      const result = await claimOrderPaymentSubmitted(
        data.orderId,
        data.utr.toUpperCase()
      );

      if (result.already) {
        // Duplicate tap — refresh the UTR, no duplicate notifications.
        return NextResponse.json({
          success: true,
          orderId: data.orderId,
          status: "PENDING_CONFIRMATION",
          upi: true,
          duplicate: true,
          message: "We already have your reference — verification in progress.",
        });
      }

      if (!result.claimed) {
        // Terminal state (already verified / rejected / delivered).
        return NextResponse.json({
          success: true,
          orderId: data.orderId,
          status: internalOrder.status,
          upi: true,
          idempotent: true,
        });
      }

      const updated = await getOrderDurable(data.orderId);
      const final = updated || internalOrder;

      // Founder: "verify this UTR" ping. Customer: order received,
      // we're verifying (email + WhatsApp received template).
      await Promise.all([
        notifyFounder(final, "utr_submitted"),
        notifyCustomer(final, "payment_verifying"),
      ]);

      return NextResponse.json({
        success: true,
        orderId: data.orderId,
        status: "PENDING_CONFIRMATION",
        upi: true,
        utr: data.utr,
        message:
          "Payment reference received. We're verifying it — usually done within a few hours.",
      });
    }

    // ── COD (legacy path — create-order now confirms COD inline,
    //    but older clients / retries may still land here) ──
    if (data.paymentMethod === "cod" || data.razorpayOrderId?.startsWith("cod_")) {
      if (internalOrder.status === "CONFIRMED" || internalOrder.paymentMethod === "cod") {
        return NextResponse.json({
          success: true,
          orderId: data.orderId,
          status: internalOrder.status === "CONFIRMED" ? "CONFIRMED" : "PAID",
          cod: true,
          idempotent: true,
          message: "Order confirmed. Pay on delivery.",
        });
      }
      const updated = await updateOrder(data.orderId, {
        razorpayOrderId: data.razorpayOrderId,
        razorpayPaymentId: null,
        razorpaySignature: null,
        status: "CONFIRMED",
        paymentMethod: "cod",
      });
      if (updated) {
        await Promise.all([
          notifyFounder(updated, "new_order"),
          notifyCustomer(updated, "order_confirmed_cod"),
        ]);
      }
      return NextResponse.json({
        success: true,
        orderId: data.orderId,
        status: "CONFIRMED",
        cod: true,
        message: "Order confirmed. Pay on delivery.",
      });
    }

    // ── Razorpay (primary): signature + server-side status check ──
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
      internalOrder.status === "PREPARING" ||
      internalOrder.status === "PACKED" ||
      internalOrder.status === "SHIPPED" ||
      internalOrder.status === "DELIVERED"
    ) {
      return NextResponse.json({
        success: true,
        orderId: data.orderId,
        status: internalOrder.status,
        idempotent: true,
      });
    }

    // CHECK 1 — HMAC signature over "order_id|payment_id" with our
    // key secret. Razorpay's documented proof; cannot be forged.
    const expectedSignature = expectedPaymentSignature(
      data.razorpayOrderId,
      data.razorpayPaymentId
    );

    if (expectedSignature !== data.razorpaySignature) {
      console.warn(
        `🚫 Signature verification FAILED for order ${data.orderId} (payment ${data.razorpayPaymentId})`
      );
      await updateOrder(data.orderId, { status: "FAILED" }).catch(() => {});
      return NextResponse.json(
        {
          error:
            "Payment verification failed. No money was taken — please try again.",
        },
        { status: 400 }
      );
    }

    // CHECK 2 — server-side payment status verification against the
    // Razorpay API: right payment, right order, right amount,
    // captured. A contradiction (wrong amount / failed / refunded)
    // blocks PAID no matter what the browser sent.
    const verification = await verifyPaymentWithApi({
      razorpayOrderId: data.razorpayOrderId,
      razorpayPaymentId: data.razorpayPaymentId,
      expectedAmount: internalOrder.amount,
      expectedRazorpayOrderId: internalOrder.razorpayOrderId || undefined,
    });

    if (!verification.ok) {
      console.warn(
        `🚫 Razorpay API verification FAILED for order ${data.orderId}: ${verification.reason}`
      );
      return NextResponse.json(
        {
          error:
            verification.reason ||
            "Payment could not be verified with the gateway. If money left your account it will auto-refund — please contact us.",
        },
        { status: 400 }
      );
    }
    if (!verification.apiChecked) {
      console.warn(
        `⚠️ Razorpay API unreachable while verifying order ${data.orderId} (${verification.reason}) — accepted on HMAC signature`
      );
    }

    // Atomic claim — the Razorpay webhook races this redirect. Whoever
    // claims first confirms; the loser returns idempotent, so exactly
    // one notification set ever fires.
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

    const updated = await getOrderDurable(data.orderId);
    // Capped — a slow WhatsApp/email API must not hold the customer's
    // success response hostage after they already paid.
    await Promise.race([
      notifyCustomer(updated || internalOrder, "payment_received"),
      new Promise((r) => setTimeout(r, 6000)),
    ]).catch(() => {});

    return NextResponse.json({
      success: true,
      orderId: data.orderId,
      status: "PAID",
    });
  } catch (e: any) {
    console.error("❌ /api/checkout/verify error:", e);
    return NextResponse.json(
      { error: "Could not verify payment", message: e.message },
      { status: 500 }
    );
  }
}
