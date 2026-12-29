import { NextRequest, NextResponse } from "next/server";
import Razorpay from "razorpay";
import {
  createOrder,
  updateOrder,
  findRecentDuplicateOrder,
  countRecentOrdersForPhone,
  type Order,
} from "@/lib/orders";

class LineError extends Error {}
import { products } from "@/lib/products";
import {
  computeTotals,
  MIN_ORDER_TOTAL,
  MAX_ORDER_TOTAL,
  MAX_QTY_PER_ITEM,
  MAX_ORDER_ITEMS,
} from "@/lib/pricing";
import { getUpiId } from "@/lib/settings";
import { notifyFounder, notifyCustomer } from "@/lib/notify";
import { rateLimited, clientIp } from "@/lib/rate-limit";
import { touchCustomerProfile } from "@/lib/customers";
import { z } from "zod";

// ─────────────────────────────────────────────────────────────────
// ORDER CREATION — the server is the ONLY source of truth for prices.
// The browser sends just product ids + quantities; prices are looked
// up from products.ts here. Tampered payloads are rejected.
// ─────────────────────────────────────────────────────────────────

const CheckoutSchema = z.object({
  customerName: z.string().trim().min(2).max(80),
  customerEmail: z.string().trim().email().max(120),
  customerPhone: z
    .string()
    .trim()
    .transform((v) => v.replace(/\s+/g, ""))
    .refine((v) => /^[6-9]\d{9}$/.test(v.replace(/\D/g, "")) || /^\+?91[6-9]\d{9}$/.test(v.replace(/\D/g, "")), {
      message: "Enter a valid 10-digit Indian mobile number",
    }),
  shippingAddress: z.string().trim().min(5).max(300),
  shippingCity: z.string().trim().min(2).max(60),
  shippingPincode: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter a valid 6-digit pincode"),
  shippingState: z.string().trim().min(2).max(60),
  paymentMethod: z.enum(["online", "cod", "upi"]).default("upi"),
  // id + quantity ONLY — price/name come from the server catalog.
  items: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        quantity: z.number().int().min(1).max(MAX_QTY_PER_ITEM),
      })
    )
    .min(1)
    .max(MAX_ORDER_ITEMS),
});

function normalizePhone(p: string): string {
  let digits = p.replace(/\D/g, "");
  if (digits.length === 12 && digits.startsWith("91")) digits = digits.slice(2);
  if (digits.length === 11 && digits.startsWith("0")) digits = digits.slice(1);
  return digits; // 10 digits
}

function getRazorpay() {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  if (!key_id || !key_secret) {
    return null;
  }
  if (
    key_id.includes("YOUR_") ||
    key_id.includes("rzp_test_YOUR") ||
    key_secret.includes("YOUR_")
  ) {
    return null;
  }
  return new Razorpay({ key_id, key_secret });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const parsed = CheckoutSchema.safeParse(body);
    if (!parsed.success) {
      const msg = parsed.error.issues[0]?.message || "Invalid request";
      return NextResponse.json({ error: msg }, { status: 400 });
    }

    const data = parsed.data;
    const phone = normalizePhone(data.customerPhone);

    // ── Abuse guards ──
    const ip = clientIp(req);
    if (rateLimited(`create:${ip}`, 8, 10 * 60 * 1000)) {
      return NextResponse.json(
        { error: "Too many attempts from this device. Please wait a few minutes." },
        { status: 429 }
      );
    }
    const recentForPhone = await countRecentOrdersForPhone(phone, 60 * 60 * 1000);
    if (recentForPhone >= 6) {
      return NextResponse.json(
        { error: "Too many orders from this phone number. Please contact us if this is a mistake." },
        { status: 429 }
      );
    }

    // ── Server-side price resolution (never trust the browser) ──
    const resolved = data.items.map((line) => {
      const product = products.find((p) => p.id === line.id || p.slug === line.id);
      if (!product) {
        throw new LineError(`Unknown product: ${line.id}`);
      }
      if ((product as any).hidden) {
        throw new LineError(`Product not available: ${product.name}`);
      }
      return {
        id: product.id,
        name: product.name,
        price: product.price, // SERVER price — the only one that counts
        quantity: line.quantity,
      };
    });

    const totals = computeTotals(resolved, data.paymentMethod);

    if (totals.total < MIN_ORDER_TOTAL) {
      return NextResponse.json(
        { error: "Order amount too low" },
        { status: 400 }
      );
    }
    if (totals.total > MAX_ORDER_TOTAL) {
      return NextResponse.json(
        { error: "Order amount too high — please contact us for bulk orders" },
        { status: 400 }
      );
    }

    // ── Duplicate guard (UPI: same unpaid cart re-submitted) ──
    if (data.paymentMethod === "upi") {
      const dupe = await findRecentDuplicateOrder({
        phone,
        paymentMethod: "upi",
        itemsTotal: totals.itemsTotal,
      });
      if (dupe) {
        // Same customer, same cart, still unpaid — return the existing
        // order instead of creating a twin. No duplicate notifications.
        return NextResponse.json({
          orderId: dupe.id,
          razorpayOrderId: null,
          amount: dupe.amount,
          itemsTotal: dupe.itemsTotal,
          shipping: dupe.shipping,
          codFee: 0,
          currency: "INR",
          upi: true,
          upiId: await getUpiId(),
          upiPayee: "HAIR LAB.",
          key: null,
          duplicate: true,
        });
      }
    }

    // ── Create the order ──
    const order = await createOrder({
      customerName: data.customerName,
      customerEmail: data.customerEmail,
      customerPhone: phone,
      shippingAddress: data.shippingAddress,
      shippingCity: data.shippingCity,
      shippingPincode: data.shippingPincode,
      shippingState: data.shippingState,
      items: resolved,
      paymentMethod: data.paymentMethod,
    });

    // Persist the computed totals (server-authoritative).
    await updateOrder(order.id, {
      amount: totals.total,
      itemsTotal: totals.itemsTotal,
      shipping: totals.shipping,
      codFee: totals.codFee,
    });
    const fullOrder: Order = { ...order, ...totals };

    // Keep the customer's account profile fresh (prefill next time).
    touchCustomerProfile(data.customerEmail, data.customerName, phone).catch(() => {});

    // ── COD: confirmed immediately (paid on delivery) ──
    if (data.paymentMethod === "cod") {
      await updateOrder(order.id, {
        status: "CONFIRMED",
      });
      fullOrder.status = "CONFIRMED";
      // Founder ping + customer confirmation (best-effort, logged).
      await Promise.all([
        notifyFounder(fullOrder, "new_order"),
        notifyCustomer(fullOrder, "order_confirmed_cod"),
      ]);
      return NextResponse.json({
        orderId: order.id,
        razorpayOrderId: null,
        amount: totals.total,
        itemsTotal: totals.itemsTotal,
        shipping: totals.shipping,
        codFee: totals.codFee,
        currency: "INR",
        cod: true,
        key: null,
      });
    }

    // ── Manual UPI: order stays CREATED until the founder verifies
    //    the payment. Nothing is marked paid here — ever. ──
    if (data.paymentMethod === "upi") {
      await notifyFounder(fullOrder, "new_order");
      return NextResponse.json({
        orderId: order.id,
        razorpayOrderId: null,
        amount: totals.total,
        itemsTotal: totals.itemsTotal,
        shipping: totals.shipping,
        codFee: 0,
        currency: "INR",
        upi: true,
        upiId: await getUpiId(),
        upiPayee: "HAIR LAB.",
        key: null,
      });
    }

    // ── Online (Razorpay) ──
    await notifyFounder(fullOrder, "new_order");

    const razorpay = getRazorpay();
    if (!razorpay) {
      console.warn("⚠️ Razorpay keys not set or invalid.");
      return NextResponse.json(
        {
          error:
            "Card payments are temporarily unavailable. Please choose UPI or COD.",
        },
        { status: 503 }
      );
    }

    let razorpayOrder;
    try {
      razorpayOrder = await razorpay.orders.create({
        amount: totals.total,
        currency: "INR",
        receipt: order.id,
        notes: {
          customerName: data.customerName,
          customerEmail: data.customerEmail,
          customerPhone: phone,
          paymentMethod: data.paymentMethod,
        },
      });
    } catch (rpError: any) {
      console.error("❌ Razorpay API error:", JSON.stringify(rpError, null, 2));
      const errMsg =
        rpError?.error?.description ||
        rpError?.message ||
        "Razorpay API call failed";
      return NextResponse.json(
        {
          error: "Payment gateway error: " + errMsg,
          details: rpError?.error || rpError,
        },
        { status: 502 }
      );
    }

    await updateOrder(order.id, {
      razorpayOrderId: razorpayOrder.id,
    });

    return NextResponse.json({
      orderId: order.id,
      razorpayOrderId: razorpayOrder.id,
      amount: totals.total,
      itemsTotal: totals.itemsTotal,
      shipping: totals.shipping,
      codFee: totals.codFee,
      currency: "INR",
      key: process.env.RAZORPAY_KEY_ID,
    });
  } catch (e: any) {
    if (e instanceof LineError) {
      return NextResponse.json({ error: e.message }, { status: 400 });
    }
    console.error("❌ /api/checkout/create-order error:", e);
    return NextResponse.json(
      {
        error: "Could not create order",
        message: e?.message || String(e),
      },
      { status: 500 }
    );
  }
}
