import { NextRequest, NextResponse } from "next/server";
import { getOrderDurable } from "@/lib/orders";
import { getUpiId } from "@/lib/settings";
import { rateLimited, clientIp } from "@/lib/rate-limit";
import type { OrderStatus } from "@/lib/order-state";

// ─────────────────────────────────────────────────────────────────
// PUBLIC ORDER TRACKING — anyone with the order link can poll it,
// so it returns ONLY what the customer needs to see. No email, no
// full phone, no street address (a link can be forwarded, screens
// shared). The founder sees everything in /admin instead.
// ─────────────────────────────────────────────────────────────────

function maskPhone(phone: string): string {
  const digits = (phone || "").replace(/\D/g, "");
  const last4 = digits.slice(-4);
  return `••••• ${last4}`;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await params;

    // Poll endpoint — light rate limit so it can't be scraped hard.
    if (rateLimited(`track:${clientIp(req)}:${id}`, 60, 60 * 1000)) {
      return NextResponse.json(
        { error: "Too many requests" },
        { status: 429 }
      );
    }

    // Durable: the email link may be opened long after the checkout,
    // on a different serverless instance than the one that created
    // the order. Rebuild from Razorpay (receipt lookup) when this
    // instance's /tmp DB has never seen it.
    const order = await getOrderDurable(id);

    if (!order) {
      return NextResponse.json(
        { error: "Order not found" },
        { status: 404 }
      );
    }

    // Display normalisation for legacy rows: a COD order marked PAID
    // (old flow) is shown as CONFIRMED — COD is paid on delivery.
    let status: OrderStatus = order.status;
    if (order.paymentMethod === "cod" && status === "PAID") {
      status = "CONFIRMED";
    }

    return NextResponse.json({
      id: order.id,
      amount: order.amount,
      itemsTotal: order.itemsTotal,
      shipping: order.shipping,
      codFee: order.codFee,
      paymentMethod: order.paymentMethod,
      status,
      createdAt: order.createdAt,
      items: order.items.map((i) => ({
        name: i.name,
        quantity: i.quantity,
        price: i.price,
      })),
      // Minimal personalisation — first name + masked phone only.
      firstName: order.customerName.split(" ")[0],
      phoneMasked: maskPhone(order.customerPhone),
      shipTo: `${order.shippingCity}, ${order.shippingState} ${order.shippingPincode}`,
      // UPI details for orders still awaiting payment — same source
      // as checkout (env > admin setting > default), never a
      // hard-coded second copy. (Legacy manual-UPI orders only.)
      upiId:
        order.paymentMethod === "upi" &&
        (status === "CREATED" || status === "PENDING_CONFIRMATION")
          ? await getUpiId()
          : undefined,
      upiPayee:
        order.paymentMethod === "upi" &&
        (status === "CREATED" || status === "PENDING_CONFIRMATION")
          ? "HAIR LAB."
          : undefined,
      // Razorpay repayment for online orders still awaiting payment:
      // the tracking page offers a "Pay now" button that reopens the
      // hosted checkout with the SAME still-open Razorpay order. The
      // key id is Razorpay's publishable key (public by design — the
      // same one checkout.js uses); the key SECRET never leaves the
      // server. No PII here.
      razorpayOrderId:
        order.paymentMethod === "online" && status === "CREATED"
          ? order.razorpayOrderId
          : undefined,
      key:
        order.paymentMethod === "online" && status === "CREATED"
          ? process.env.RAZORPAY_KEY_ID
          : undefined,
      // Show that their reference was received (never the UTR itself).
      utrSubmitted: Boolean(order.utr),
    });
  } catch (e) {
    console.error("❌ /api/orders/[id] error:", e);
    return NextResponse.json(
      { error: "Could not fetch order" },
      { status: 500 }
    );
  }
}
