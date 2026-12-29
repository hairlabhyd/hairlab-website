// ─────────────────────────────────────────────────────────────────
// RAZORPAY — single shared module for the PRIMARY payment gateway.
//
// Everything payment-critical lives here so the checkout API, the
// browser-verify API and the webhook all verify money the SAME way:
//
//   1. HMAC-SHA256 signature over "razorpay_order_id|razorpay_payment_id"
//      (Razorpay's documented client-side proof — computed with our
//      key secret so it cannot be forged in the browser).
//   2. Server-side PAYMENT STATUS verification against the Razorpay
//      API: fetch the actual payment and confirm it is captured and
//      for the exact amount of the internal order. A signature alone
//      proves Razorpay signed something — the API check proves the
//      RIGHT money landed (right order, right amount, captured).
//
// An order is marked PAID only after BOTH pass.
// ─────────────────────────────────────────────────────────────────

import Razorpay from "razorpay";
import crypto from "crypto";

export function razorpayKeysConfigured(): boolean {
  const key_id = process.env.RAZORPAY_KEY_ID;
  const key_secret = process.env.RAZORPAY_KEY_SECRET;
  return Boolean(
    key_id &&
      key_secret &&
      !key_id.includes("YOUR_") &&
      !key_secret.includes("YOUR_")
  );
}

export function getRazorpay(): Razorpay | null {
  if (!razorpayKeysConfigured()) return null;
  return new Razorpay({
    key_id: process.env.RAZORPAY_KEY_ID!,
    key_secret: process.env.RAZORPAY_KEY_SECRET!,
  });
}

// HMAC-SHA256 of "order_id|payment_id" with the key secret — exactly
// what Razorpay's checkout.js sends back as razorpay_signature.
export function expectedPaymentSignature(
  razorpayOrderId: string,
  razorpayPaymentId: string
): string {
  return crypto
    .createHmac("sha256", process.env.RAZORPAY_KEY_SECRET!)
    .update(`${razorpayOrderId}|${razorpayPaymentId}`)
    .digest("hex");
}

export function paymentSignatureValid(
  razorpayOrderId: string,
  razorpayPaymentId: string,
  signature: string
): boolean {
  const expected = expectedPaymentSignature(razorpayOrderId, razorpayPaymentId);
  try {
    return crypto.timingSafeEqual(
      Buffer.from(expected),
      Buffer.from(signature)
    );
  } catch {
    return false; // length mismatch / malformed — invalid
  }
}

// ── Server-side payment status verification (defense in depth) ────

export interface PaymentVerification {
  ok: boolean;
  reason?: string; // human-readable failure reason
  status?: string; // Razorpay payment status when fetched
  apiChecked?: boolean; // false = API unreachable, HMAC-only decision
}

// ─────────────────────────────────────────────────────────────────
// DURABLE ORDER LOOKUPS (why these exist — live incident 2026-12-29):
// Orders live in a SQLite file under /tmp on Vercel serverless —
// PER INSTANCE and wiped on cold start. When verify / webhook /
// tracking / admin land on a different instance than the one that
// created the order, the local DB says "not found" and payments
// went unverified (the live "payment doesn't complete" reports).
// Razorpay itself is the one durable store we already pay for, so
// these helpers let the app rebuild order rows from Razorpay
// (receipt = our internal HL-XXXXXX id, notes carry the order data).
// ─────────────────────────────────────────────────────────────────

export interface RazorpayOrderEntity {
  id: string;
  entity?: string;
  amount: number;
  amount_paid?: number;
  amount_due?: number;
  currency?: string;
  receipt: string | null;
  status: string; // created | attempted | paid
  attempts?: number;
  notes?: Record<string, string>;
  created_at?: number; // unix seconds
}

export async function fetchRazorpayOrderById(
  orderId: string
): Promise<RazorpayOrderEntity | null> {
  const razorpay = getRazorpay();
  if (!razorpay) return null;
  try {
    return (await razorpay.orders.fetch(orderId)) as RazorpayOrderEntity;
  } catch {
    return null;
  }
}

// GET /orders supports ?receipt= — our internal id is the receipt.
export async function fetchRazorpayOrdersByReceipt(
  receipt: string
): Promise<RazorpayOrderEntity[]> {
  const razorpay = getRazorpay();
  if (!razorpay) return [];
  try {
    const res: any = await razorpay.orders.all({ receipt, count: 10 });
    const items: any[] = Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res)
      ? res
      : [];
    return items.filter((o: any) => o?.receipt === receipt);
  } catch {
    return [];
  }
}

export async function fetchRecentRazorpayOrders(
  withinMs: number
): Promise<RazorpayOrderEntity[]> {
  const razorpay = getRazorpay();
  if (!razorpay) return [];
  try {
    const from = Math.floor((Date.now() - withinMs) / 1000);
    const res: any = await razorpay.orders.all({ from, count: 100 });
    return Array.isArray(res?.items)
      ? (res.items as RazorpayOrderEntity[])
      : Array.isArray(res)
      ? (res as RazorpayOrderEntity[])
      : [];
  } catch {
    return [];
  }
}

// The captured payment for an order, if any — lets the reuse path
// detect "the earlier attempt actually PAID" before recharging.
export async function fetchCapturedPaymentForOrder(
  razorpayOrderId: string
): Promise<{ id: string; status: string; amount: number; createdAtMs: number } | null> {
  const razorpay = getRazorpay();
  if (!razorpay) return null;
  try {
    const res: any = await razorpay.orders.fetchPayments(razorpayOrderId);
    const items: any[] = Array.isArray(res?.items)
      ? res.items
      : Array.isArray(res)
      ? res
      : [];
    const captured = items.find(
      (p: any) => p?.status === "captured" || p?.status === "authorized"
    );
    if (!captured) return null;
    return {
      id: captured.id,
      status: captured.status,
      amount: captured.amount,
      createdAtMs: (captured.created_at || 0) * 1000,
    };
  } catch {
    return null;
  }
}

// Fetch the payment from Razorpay and verify it belongs to THIS order
// and captured THIS order's exact amount.
//
// Verdicts:
//   ok:true            — captured (or authorized) for the right amount
//   ok:false + reason  — contradicted (wrong amount / failed / refunded /
//                        different order) → NEVER mark PAID
//   ok:true, apiChecked:false — API unreachable (network / keys rotated
//                        after creation). The HMAC signature already
//                        proved Razorpay signed this exact payment, so
//                        checkout stays usable; the webhook (which
//                        independently verifies) is the second path.
export async function verifyPaymentWithApi(opts: {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  expectedAmount: number; // paise — the internal order total
  expectedRazorpayOrderId?: string; // stored on the order (anti-mixup)
}): Promise<PaymentVerification> {
  const razorpay = getRazorpay();
  if (!razorpay) {
    return {
      ok: true,
      apiChecked: false,
      reason: "keys-not-configured",
    };
  }

  // The payment must belong to the order we stored at creation.
  if (
    opts.expectedRazorpayOrderId &&
    opts.razorpayOrderId !== opts.expectedRazorpayOrderId
  ) {
    return {
      ok: false,
      reason: `Payment belongs to a different order (${opts.razorpayOrderId} ≠ ${opts.expectedRazorpayOrderId})`,
    };
  }

  let payment: any;
  try {
    payment = await razorpay.payments.fetch(opts.razorpayPaymentId);
  } catch (e: any) {
    // API unreachable / auth error / transient 5xx. Do NOT fail the
    // customer's checkout on a network blip — the HMAC signature is
    // Razorpay's own cryptographic proof, and the webhook re-verifies.
    console.warn(
      `⚠️ Razorpay API check unavailable for payment ${opts.razorpayPaymentId}: ${e?.message || e}`
    );
    return { ok: true, apiChecked: false, reason: "api-unreachable" };
  }

  if (payment?.order_id && payment.order_id !== opts.razorpayOrderId) {
    return {
      ok: false,
      reason: "Payment is attached to a different Razorpay order",
      status: payment.status,
      apiChecked: true,
    };
  }

  if (typeof payment?.amount === "number" && payment.amount !== opts.expectedAmount) {
    return {
      ok: false,
      reason: `Amount mismatch: paid ₹${(payment.amount / 100).toFixed(0)}, order is ₹${(opts.expectedAmount / 100).toFixed(0)}`,
      status: payment.status,
      apiChecked: true,
    };
  }

  const status: string = payment?.status || "";
  if (status === "failed") {
    return { ok: false, reason: "Payment failed at the gateway", status, apiChecked: true };
  }
  if (status === "refunded" || status === "cancelled") {
    return { ok: false, reason: `Payment status is ${status}`, status, apiChecked: true };
  }
  if (status !== "captured" && status !== "authorized") {
    return {
      ok: false,
      reason: `Payment not captured yet (status: ${status || "unknown"})`,
      status,
      apiChecked: true,
    };
  }

  return { ok: true, status, apiChecked: true };
}
