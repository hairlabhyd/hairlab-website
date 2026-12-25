"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Check,
  Phone,
  MessageCircle,
  Package,
  Clock,
  XCircle,
  Truck,
  Sparkles,
} from "lucide-react";

interface OrderInfo {
  id: string;
  amount: number;
  paymentMethod: string;
  customerName: string;
  status: string;
  items: { name: string; quantity: number; price: number }[];
  upiId?: string;
  upiPayee?: string;
}

// Blinkit-style live tracking: the page polls the order every 10 seconds,
// so the moment the founder verifies the payment at /admin/orders, this
// screen flips from amber "Verifying payment" to green "Confirmed" on its
// own — no refresh, no email wait. This is the Blinkit behaviour: the
// order page IS the source of truth.
const POLL_MS = 10000;

function OrderConfirmationContent() {
  const searchParams = useSearchParams();
  const orderId = searchParams.get("id");
  const [order, setOrder] = useState<OrderInfo | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!orderId) {
      setLoading(false);
      return;
    }

    let cancelled = false;

    async function fetchOrder() {
      try {
        const res = await fetch(`/api/orders/${orderId}`, {
          cache: "no-store",
        });
        if (res.ok && !cancelled) {
          const data = await res.json();
          setOrder(data);
        }
      } catch (e) {
        console.error("Could not fetch order:", e);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    fetchOrder();
    const timer = setInterval(fetchOrder, POLL_MS);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [orderId]);

  // "I've Paid" from the complete-payment card: claim the payment (marks
  // the order PAID = completed) and refresh immediately so the page turns
  // green without waiting for the next poll.
  const [marking, setMarking] = useState(false);
  async function markPaid() {
    if (!orderId || marking) return;
    setMarking(true);
    try {
      await fetch("/api/checkout/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          razorpayOrderId: null,
          razorpayPaymentId: null,
          razorpaySignature: null,
          paymentMethod: "upi",
        }),
      });
    } catch {
      // best-effort — the 10s poll reflects reality regardless
    }
    try {
      const res = await fetch(`/api/orders/${orderId}`, { cache: "no-store" });
      if (res.ok) setOrder(await res.json());
    } catch {
      // ignore — poll will catch up
    }
    setMarking(false);
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[#F4ECD8] flex items-center justify-center">
        <div className="text-center">
          <Package className="h-12 w-12 text-[#7A8450] mx-auto mb-4 animate-pulse" strokeWidth={1.4} />
          <p className="font-[family-name:var(--font-playfair)] text-xl text-[#2C2416]">
            Loading your order...
          </p>
        </div>
      </div>
    );
  }

  if (!order) {
    return (
      <div className="min-h-screen bg-[#F4ECD8] flex items-center justify-center px-5">
        <div className="text-center max-w-md">
          <Package className="h-12 w-12 text-[#2C2416]/20 mx-auto mb-4" strokeWidth={1} />
          <h1 className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416] mb-3">
            Order not found
          </h1>
          <p className="text-sm text-[#2C2416]/60 mb-6">
            We couldn&apos;t find this order. Please check your email for the order confirmation link.
          </p>
          <Button
            asChild
            className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full px-6 text-[11px] tracking-[0.2em] uppercase"
          >
            <a href="/">Back to home</a>
          </Button>
        </div>
      </div>
    );
  }

  const isCod = order.paymentMethod === "cod";
  // Blinkit honesty: CREATED = order placed but payment not claimed yet —
  // the customer-facing "Incomplete" state. Tapping "I've Paid" flips it
  // to PAID = "Order completed" instantly (PhonePe-style one-tap flow).
  const isVerifying = !isCod && order.status === "PENDING_CONFIRMATION";
  const isIncomplete = order.status === "CREATED";
  const isFailed = order.status === "FAILED";
  const isShipped = order.status === "SHIPPED";
  const isPaidConfirmed =
    order.status === "CONFIRMED" || order.status === "PAID" || isShipped;

  // ── Status tracker (Blinkit-style stepper) ──
  // Each node: label, state done | active | todo, icon.
  const tracker = isFailed || isIncomplete
    ? null
    : isCod
    ? [
        { label: "Order confirmed", state: "done" as const, icon: Check },
        { label: "Hand-blending (1-2 days)", state: "active" as const, icon: Sparkles },
        { label: "Shipped", state: isShipped ? ("done" as const) : ("todo" as const), icon: Truck },
        { label: "Delivered — pay on arrival (5-10 days)", state: "todo" as const, icon: Package },
      ]
    : [
        {
          label: isVerifying ? "Verifying payment" : "Payment verified",
          state: isVerifying ? ("active" as const) : ("done" as const),
          icon: isVerifying ? Clock : Check,
        },
        {
          label: "Hand-blending (1-2 days)",
          state: isPaidConfirmed ? ("active" as const) : ("todo" as const),
          icon: Sparkles,
        },
        {
          label: "Shipped",
          state: isShipped ? ("done" as const) : ("todo" as const),
          icon: Truck,
        },
        { label: "Delivered (5-10 days)", state: "todo" as const, icon: Package },
      ];

  // UPI deep link for the "Complete payment" card (pending orders only).
  const upiDeepLink =
    (isVerifying || isIncomplete) && order.upiId
      ? `upi://pay?pa=${encodeURIComponent(order.upiId)}&pn=${encodeURIComponent(order.upiPayee || "HAIR LAB.")}&am=${Math.round(order.amount / 100)}&cu=INR&tn=${encodeURIComponent("HAIR LAB Order " + order.id.split("_").pop())}`
      : null;

  return (
    <div className="min-h-screen bg-[#F4ECD8] flex items-center justify-center px-5 py-12">
      <div className="max-w-lg w-full">
        {/* Status header */}
        <div className="text-center mb-8">
          {isIncomplete ? (
            <>
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#B8860B] text-[#F4ECD8] mb-5">
                <Clock className="h-8 w-8" strokeWidth={2} />
              </div>
              <h1 className="font-[family-name:var(--font-playfair)] text-3xl sm:text-4xl text-[#2C2416] leading-tight">
                Order incomplete.
                <br />
                <span className="italic text-[#B8860B]">Payment pending.</span>
              </h1>
              <p className="mt-4 text-[#2C2416]/70 leading-relaxed">
                Pay ₹{(order.amount / 100).toFixed(0)} via UPI below — the moment you tap &ldquo;I&rsquo;ve Paid&rdquo;, this order completes. Unpaid orders auto-cancel after 30 minutes.
              </p>
            </>
          ) : isVerifying ? (
            <>
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#B8860B] text-[#F4ECD8] mb-5">
                <Clock className="h-8 w-8" strokeWidth={2} />
              </div>
              <h1 className="font-[family-name:var(--font-playfair)] text-3xl sm:text-4xl text-[#2C2416] leading-tight">
                Order received.
                <br />
                <span className="italic text-[#B8860B]">Verifying payment.</span>
              </h1>
              <p className="mt-4 text-[#2C2416]/70 leading-relaxed">
                We&apos;ve received your order. Once we verify the payment in our UPI account, your order is confirmed and hand-blending begins — usually within a few hours. This page updates live.
              </p>
            </>
          ) : isFailed ? (
            <>
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#B8553C] text-[#F4ECD8] mb-5">
                <XCircle className="h-8 w-8" strokeWidth={2} />
              </div>
              <h1 className="font-[family-name:var(--font-playfair)] text-3xl sm:text-4xl text-[#2C2416] leading-tight">
                Payment couldn&apos;t
                <br />
                <span className="italic text-[#B8553C]">be verified.</span>
              </h1>
              <p className="mt-4 text-[#2C2416]/70 leading-relaxed">
                We couldn&apos;t match this payment in our UPI account. If you&apos;ve already paid, message us on WhatsApp with your order ID and we&apos;ll sort it out right away.
              </p>
            </>
          ) : (
            <>
              <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#7A8450] text-[#F4ECD8] mb-5">
                <Check className="h-8 w-8" strokeWidth={2} />
              </div>
              <h1 className="font-[family-name:var(--font-playfair)] text-3xl sm:text-4xl text-[#2C2416] leading-tight">
                Order completed.
                <br />
                <span className="italic text-[#7A8450]">Your ritual begins tonight.</span>
              </h1>
              <p className="mt-4 text-[#2C2416]/70 leading-relaxed">
                {isCod
                  ? "Order confirmed. Pay when it arrives (5-10 days)."
                  : "Payment received. We're hand-blending your bottle now."}
              </p>
            </>
          )}
        </div>

        {/* Complete payment — for pending UPI orders. The customer may have
            dismissed the cart banner without paying; offer the deep link
            again so they can finish right here. */}
        {upiDeepLink && (
          <div className="bg-[#1A3D2A] text-[#F4ECD8] rounded-sm p-5 mb-6">
            <p className="text-[10px] tracking-[0.3em] uppercase text-[#B8860B] mb-1">
              Complete payment
            </p>
            <p className="text-sm text-[#F4ECD8]/80 leading-relaxed mb-3">
              Pay ₹{(order.amount / 100).toFixed(0)} to complete your order. Your UPI app opens with the amount filled in — pay, come back, tap &ldquo;I&rsquo;ve Paid&rdquo; and this page turns green instantly.
            </p>
            <div className="space-y-2">
              <a
                href={upiDeepLink.replace("upi://", "phonepe://")}
                className="block text-center bg-[#F4ECD8] text-[#1A3D2A] py-3 rounded-sm text-[11px] tracking-[0.2em] uppercase font-medium hover:bg-white transition-colors"
              >
                Pay with PhonePe
              </a>
              <a
                href={upiDeepLink}
                className="block text-center border border-[#F4ECD8]/30 text-[#F4ECD8] py-2.5 rounded-sm text-[10px] tracking-[0.15em] uppercase hover:bg-[#F4ECD8]/10 transition-colors"
              >
                Other UPI app (GPay / Paytm)
              </a>
              <button
                type="button"
                onClick={markPaid}
                disabled={marking}
                className="block w-full text-center bg-[#7A8450] text-[#F4ECD8] py-3 rounded-sm text-[11px] tracking-[0.2em] uppercase font-medium hover:bg-[#5C6B3A] transition-colors disabled:opacity-60"
              >
                {marking ? "Completing…" : "✓ I've Paid — Complete Order"}
              </button>
            </div>
          </div>
        )}

        {/* Order details card */}
        <div className="bg-white rounded-sm shadow-lg shadow-[#2C2416]/8 p-6 sm:p-8 mb-6">
          <div className="flex items-center justify-between pb-4 border-b border-[#2C2416]/10">
            <span className="text-[10px] tracking-[0.3em] uppercase text-[#2C2416]/60">
              Order ID
            </span>
            <span className="font-mono text-xs text-[#2C2416] font-medium">
              {order.id}
            </span>
          </div>

          <div className="py-4 space-y-3">
            {order.items.map((item, i) => (
              <div key={i} className="flex items-center justify-between text-sm">
                <span className="text-[#2C2416]/85">
                  {item.name} × {item.quantity}
                </span>
                <span className="font-medium text-[#2C2416]">
                  ₹{(item.price / 100).toFixed(0)}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-4 border-t border-[#2C2416]/10 flex items-end justify-between">
            <div>
              <p className="text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/60">
                Total
              </p>
              <p className="text-[11px] text-[#2C2416]/50 mt-1">
                {isCod
                  ? "Pay on delivery"
                  : isVerifying
                  ? "Verifying payment"
                  : "Paid online"}
              </p>
            </div>
            <span className="font-[family-name:var(--font-playfair)] text-3xl text-[#2C2416]">
              ₹{(order.amount / 100).toFixed(0)}
            </span>
          </div>
        </div>

        {/* Customer info */}
        <div className="bg-[#FBF6E9] rounded-sm p-5 mb-6">
          <p className="text-[10px] tracking-[0.3em] uppercase text-[#5C6B3A] mb-3">
            Shipping to
          </p>
          <p className="font-medium text-[#2C2416]">{order.customerName}</p>
          <p className="text-sm text-[#2C2416]/70 mt-1">
            We&apos;ll send tracking info to your email once it ships.
          </p>
        </div>

        {/* Blinkit-style live status tracker */}
        {tracker && (
          <div className="bg-white rounded-sm shadow-lg shadow-[#2C2416]/8 p-6 mb-6">
            <p className="text-[10px] tracking-[0.3em] uppercase text-[#2C2416]/60 mb-5">
              Order status · updates live
            </p>
            <div className="space-y-0">
              {tracker.map((node, i) => {
                const isLast = i === tracker.length - 1;
                const Icon = node.icon;
                return (
                  <div key={i} className="flex gap-3">
                    {/* Rail + node */}
                    <div className="flex flex-col items-center">
                      <div
                        className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
                          node.state === "done"
                            ? "bg-[#7A8450] text-[#F4ECD8]"
                            : node.state === "active"
                            ? "bg-[#B8860B] text-[#F4ECD8] animate-pulse"
                            : "bg-[#2C2416]/8 text-[#2C2416]/30"
                        }`}
                      >
                        <Icon className="h-4 w-4" strokeWidth={2.2} />
                      </div>
                      {!isLast && (
                        <div
                          className={`w-0.5 flex-1 min-h-[26px] my-0.5 ${
                            node.state === "done" ? "bg-[#7A8450]" : "bg-[#2C2416]/10"
                          }`}
                        />
                      )}
                    </div>
                    {/* Label */}
                    <p
                      className={`text-sm leading-tight pb-5 ${
                        node.state === "done"
                          ? "text-[#2C2416] font-medium"
                          : node.state === "active"
                          ? "text-[#8C6708] font-medium"
                          : "text-[#2C2416]/45"
                      }`}
                    >
                      {node.label}
                    </p>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Actions */}
        <div className="grid grid-cols-2 gap-3">
          <Button
            asChild
            className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-5 text-[11px] tracking-[0.2em] uppercase"
          >
            <a href={`https://wa.me/917673903617?text=${encodeURIComponent(`Hi! I have a question about my order ${order.id}`)}`} target="_blank" rel="noopener noreferrer">
              <MessageCircle className="mr-2 h-4 w-4" />
              WhatsApp us
            </a>
          </Button>
          <Button
            asChild
            variant="outline"
            className="bg-[#FBF6E9] border-[#2C2416]/15 text-[#2C2416] hover:bg-[#2C2416]/5 rounded-full py-5 text-[11px] tracking-[0.2em] uppercase"
          >
            <a href="tel:+917673903617">
              <Phone className="mr-2 h-4 w-4" />
              Call us
            </a>
          </Button>
        </div>

        <p className="text-center text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/40 mt-8">
          Made with intention · HAIR LAB.
        </p>
      </div>
    </div>
  );
}

export default function OrderConfirmationPage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen bg-[#F4ECD8] flex items-center justify-center">
          <div className="text-center">
            <Package className="h-12 w-12 text-[#7A8450] mx-auto mb-4 animate-pulse" strokeWidth={1.4} />
            <p className="font-[family-name:var(--font-playfair)] text-xl text-[#2C2416]">
              Loading your order...
            </p>
          </div>
        </div>
      }
    >
      <OrderConfirmationContent />
    </Suspense>
  );
}
