import { NextRequest, NextResponse } from "next/server";
import {
  createOrder,
  updateOrder,
  findRecentDuplicateOrder,
  findRecentPaidOrder,
  countRecentOrdersForPhone,
  findRazorpayOrdersForPhone,
  reconstructOrderFromRazorpayEntity,
  itemsSignatureNote,
  type Order,
} from "@/lib/orders";
import {
  getRazorpay,
  razorpayKeysConfigured,
  fetchRazorpayOrderById,
  fetchCapturedPaymentForOrder,
} from "@/lib/razorpay";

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
//
// PAYMENTS: Razorpay Standard Checkout is the PRIMARY method
// ("online" — UPI intent + QR + cards + netbanking + wallets, all
// inside Razorpay's hosted modal, auto-verified server-side).
// COD remains available. The legacy manual-UPI/UTR path is kept for
// old cached clients only — the shop UI never offers it anymore.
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
  paymentMethod: z.enum(["online", "cod", "upi"]).default("online"),
  // "Buy another" after the already-paid dialog: the customer
  // explicitly wants a SECOND order for a cart they recently paid
  // for. Skips the double-charge guard below on their instruction.
  forceNew: z.boolean().optional().default(false),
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

export const maxDuration = 30;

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
    // Cart signature — two different carts that cost the same (2×Ojas
    // vs 2×Kāru) must never be treated as the same order.
    const itemsSignature = resolved
      .map((r) => `${r.id}x${r.quantity}`)
      .sort()
      .join("|");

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

    // ── Online payments need the gateway — fail fast BEFORE creating
    //    an order that could never be paid. ──
    if (data.paymentMethod === "online" && !razorpayKeysConfigured()) {
      console.warn("⚠️ Razorpay keys not set or invalid — online checkout refused.");
      return NextResponse.json(
        {
          error:
            "Online payments are temporarily unavailable. Please choose Cash on Delivery, or WhatsApp us.",
        },
        { status: 503 }
      );
    }

    // ── Duplicate guards (double-taps, retries, dismissed modals) ──
    // Same customer + same cart + still unconfirmed → reuse the
    // existing order instead of creating a twin. No duplicate
    // notifications, no orphan orders.
    if (data.paymentMethod === "upi") {
      const dupe = await findRecentDuplicateOrder({
        phone,
        paymentMethod: "upi",
        itemsTotal: totals.itemsTotal,
        itemsSignature,
      });
      if (dupe) {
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

    if (data.paymentMethod === "cod") {
      const dupe = await findRecentDuplicateOrder({
        phone,
        paymentMethod: "cod",
        itemsTotal: totals.itemsTotal,
        itemsSignature,
        statuses: ["CREATED", "CONFIRMED"],
      });
      if (dupe) {
        return NextResponse.json({
          orderId: dupe.id,
          razorpayOrderId: null,
          amount: dupe.amount,
          itemsTotal: dupe.itemsTotal,
          shipping: dupe.shipping,
          codFee: dupe.codFee,
          currency: "INR",
          cod: true,
          key: null,
          duplicate: true,
        });
      }
    }

    // Online (Razorpay): reuse a recent unpaid order for this cart —
    // the customer dismissed the modal, the bank declined, or a
    // network blip interrupted checkout. They tap Pay Now again, we
    // hand back the SAME order (and its still-open Razorpay order)
    // rather than stacking twins.
    //
    // ── DOUBLE-CHARGE GUARD (local first, then Razorpay) ──
    // If this exact cart was already PAID for recently, the customer
    // almost certainly paid, lost the confirmation page (UPI-app
    // round trip / tab discard / instance rotation), and is trying
    // again in a panic. Answer alreadyPaid — the client shows their
    // paid order instead of opening a second charge. (The client
    // offers "place a new order" for a genuine second purchase →
    // forceNew.)
    //
    // The local search only sees THIS serverless instance's /tmp DB;
    // when it misses, ask Razorpay (durable) for this phone's recent
    // orders — that covers the cross-instance case too.
    let order: Order | null = null;
    let reusedOrder = false;
    if (data.paymentMethod === "online" && !data.forceNew) {
      // ── ONE durable view, one API round trip ──
      // Pull this phone's Razorpay orders from the last hour ONCE and
      // answer both questions from it: (a) was this exact cart already
      // PAID (double-charge guard)? (b) is there a still-open order to
      // REUSE (dismissed modal / declined bank / network blip)?
      // Local-first: the local DB is checked first; Razorpay is the
      // cross-instance truth (notes carry the phone + items).
      let rzpForPhone: Awaited<ReturnType<typeof findRazorpayOrdersForPhone>> = [];
      try {
        rzpForPhone = await findRazorpayOrdersForPhone(phone, 60 * 60 * 1000);
      } catch {
        /* gateway hiccup — fall through to normal creation */
      }

      let paid = await findRecentPaidOrder({
        phone,
        itemsTotal: totals.itemsTotal,
        itemsSignature,
      });
      let paidViaRazorpay = false;
      if (!paid) {
        // Cross-instance: rebuild the answer from Razorpay's notes.
        const paidMatch = rzpForPhone.find(
          (o) =>
            o.status === "paid" &&
            o.notes?.items === itemsSignatureNote(
              data.items.map((i) => ({ id: i.id, quantity: i.quantity }))
            )
        );
        if (paidMatch) {
          const reconstructed = await reconstructOrderFromRazorpayEntity(paidMatch);
          if (reconstructed) {
            paid = reconstructed;
            paidViaRazorpay = true;
          }
        }
      }
      if (paid) {
        console.log(
          `🛡️ Double-charge guard${paidViaRazorpay ? " (Razorpay)" : ""}: ${data.customerName} re-checked-out paid order ${paid.id} — returning alreadyPaid`
        );
        return NextResponse.json({
          alreadyPaid: true,
          orderId: paid.id,
          amount: paid.amount,
        });
      }

      let dupe = await findRecentDuplicateOrder({
        phone,
        paymentMethod: "online",
        itemsTotal: totals.itemsTotal,
        itemsSignature,
      });
      if (!dupe) {
        // Cross-instance reuse: another instance may hold this
        // customer's still-open order (and its still-open Razorpay
        // order). Reusing it keeps ONE order per cart per window no
        // matter how instances rotate.
        const reusable = rzpForPhone
          .filter(
            (o) =>
              o.status !== "paid" &&
              o.notes?.items === itemsSignatureNote(
                data.items.map((i) => ({ id: i.id, quantity: i.quantity }))
              ) &&
              (o.created_at || 0) * 1000 > Date.now() - 10 * 60 * 1000
          )
          .sort((a, b) => (b.created_at || 0) - (a.created_at || 0))[0];
        if (reusable) {
          const reconstructed = await reconstructOrderFromRazorpayEntity(reusable);
          if (reconstructed) dupe = reconstructed;
        }
      }
      if (dupe) {
        order = dupe;
        reusedOrder = true;
        // Refresh contact/shipping details (the customer may have
        // edited the form between attempts) + server-authoritative totals.
        const refreshed = await updateOrder(order.id, {
          customerName: data.customerName,
          customerEmail: data.customerEmail.toLowerCase(),
          customerPhone: phone,
          shippingAddress: data.shippingAddress,
          shippingCity: data.shippingCity,
          shippingPincode: data.shippingPincode,
          shippingState: data.shippingState,
          amount: totals.total,
          itemsTotal: totals.itemsTotal,
          shipping: totals.shipping,
          codFee: 0,
        });
        if (refreshed) order = refreshed;
        console.log(`♻️ Reusing unpaid order ${order.id} for ${data.customerName} (retry)`);
      }
    }

    // ── Create the order (only when there is nothing to reuse) ──
    if (!order) {
      order = await createOrder({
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
    }
    const fullOrder: Order = { ...order!, ...totals, status: order!.status };

    // Keep the customer's account profile fresh (prefill next time).
    touchCustomerProfile(data.customerEmail, data.customerName, phone).catch(() => {});

    // ── COD: confirmed immediately (paid on delivery) ──
    if (data.paymentMethod === "cod") {
      await updateOrder(fullOrder.id, {
        status: "CONFIRMED",
      });
      fullOrder.status = "CONFIRMED";
      // Founder ping + customer confirmation (best-effort, logged).
      await Promise.all([
        notifyFounder(fullOrder, "new_order"),
        notifyCustomer(fullOrder, "order_confirmed_cod"),
      ]);
      return NextResponse.json({
        orderId: fullOrder.id,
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

    // ── Manual UPI (legacy, kept for old cached clients only — the
    //    shop UI no longer offers this): order stays CREATED until
    //    the founder verifies the payment. Nothing is marked paid
    //    here — ever. ──
    if (data.paymentMethod === "upi") {
      await notifyFounder(fullOrder, "new_order");
      return NextResponse.json({
        orderId: fullOrder.id,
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

    // ── Online (Razorpay — PRIMARY) ──
    // UPI intent + QR + cards + netbanking + wallets, all inside the
    // hosted Standard Checkout modal; verification happens server-side
    // in /api/checkout/verify + the payment.captured webhook.
    const razorpay = getRazorpay()!;

    // Reuse the still-open Razorpay order when it exists (retry after
    // dismissal/decline); create one otherwise. Razorpay orders stay
    // payable until captured, so the same order id is safe to retry.
    let razorpayOrderId = fullOrder.razorpayOrderId || null;
    if (!razorpayOrderId) {
      try {
        // ⏱ Hard 15s ceiling on the gateway call — if Razorpay hangs,
        // tell the customer to retry instead of letting the function
        // time out with an opaque 504.
        const razorpayOrder = (await Promise.race([
          razorpay.orders.create({
            amount: totals.total,
            currency: "INR",
            receipt: fullOrder.id,
            // ── FULL ORDER PAYLOAD IN NOTES (live incident 2026-12-29) ──
            // The order DB is a per-instance /tmp SQLite on Vercel:
            // verify / webhook / tracking can land on a DIFFERENT
            // instance that has never seen this order. These notes are
            // the durable copy the app rebuilds order rows from
            // (receipt = our HL-XXXXXX id). Without them a successful
            // payment could not be confirmed — the exact "shows a
            // message, returns to the same page" live failure.
            notes: {
              customerName: data.customerName.slice(0, 60),
              customerEmail: data.customerEmail.toLowerCase().slice(0, 80),
              customerPhone: phone,
              paymentMethod: data.paymentMethod,
              // EXACTLY the itemsSignatureNote() format ("manex1|karux2")
              // so the paid/reuse matchers can compare directly.
              items: itemsSignature.slice(0, 200),
              itemsTotal: String(totals.itemsTotal),
              shipping: String(totals.shipping),
              codFee: String(totals.codFee),
              shippingAddress: data.shippingAddress.slice(0, 200),
              shippingCity: data.shippingCity.slice(0, 60),
              shippingPincode: data.shippingPincode,
              shippingState: data.shippingState.slice(0, 60),
            },
          }),
          new Promise((_, reject) =>
            setTimeout(
              () => reject(new Error("Razorpay order creation timed out")),
              15000
            )
          ),
        ])) as { id: string };
        razorpayOrderId = razorpayOrder.id;
        await updateOrder(fullOrder.id, { razorpayOrderId });
      } catch (rpError: any) {
        console.error("❌ Razorpay API error:", JSON.stringify(rpError, null, 2));
        const errMsg =
          rpError?.error?.description ||
          rpError?.message ||
          "Razorpay API call failed";
        // The order stays CREATED — the customer can tap Pay Now again
        // and we'll retry the gateway on the same order.
        return NextResponse.json(
          {
            error:
              "Couldn't reach the payment gateway. Please tap Pay Now again in a moment — your order is saved.",
            details: rpError?.error || rpError?.description || errMsg,
          },
          { status: 502 }
        );
      }
    }

    // Founder ping only for genuinely new orders (not retries) — and
    // NEVER in the critical path: Gmail SMTP can take seconds (or hang
    // for a minute when throttled), which used to delay the customer's
    // payment parameters after the Pay Now tap. Capped at 3s; the
    // notification continues in the background and is logged either way.
    if (!reusedOrder) {
      void Promise.race([
        notifyFounder(fullOrder, "new_order"),
        new Promise((r) => setTimeout(r, 3000)),
      ]).catch(() => {});
    }

    return NextResponse.json({
      orderId: fullOrder.id,
      razorpayOrderId,
      amount: totals.total,
      itemsTotal: totals.itemsTotal,
      shipping: totals.shipping,
      codFee: totals.codFee,
      currency: "INR",
      key: process.env.RAZORPAY_KEY_ID,
      duplicate: reusedOrder,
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
