"use client";

import { Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { customerJourney, type OrderStatus } from "@/lib/order-state";
import { ensureRazorpay } from "@/lib/razorpay-client";
import { getActiveCheckout, clearActiveCheckout } from "@/lib/checkout-session";
import {
  Check,
  Phone,
  MessageCircle,
  Package,
  Clock,
  XCircle,
  Truck,
  Sparkles,
  AlertCircle,
  Loader2,
  Lock,
} from "lucide-react";
import { toast } from "sonner";

interface OrderInfo {
  id: string;
  amount: number;
  itemsTotal: number;
  shipping: number;
  codFee: number;
  paymentMethod: "online" | "cod" | "upi";
  status: OrderStatus;
  createdAt: string;
  items: { name: string; quantity: number; price: number }[];
  firstName?: string;
  phoneMasked?: string;
  shipTo?: string;
  upiId?: string;
  upiPayee?: string;
  utrSubmitted?: boolean;
  // Razorpay repayment — present only on unpaid online orders.
  razorpayOrderId?: string;
  key?: string;
}

// Blinkit-style live tracking: the page polls the order every 10
// seconds, so the moment the founder verifies the payment in
// /admin/orders, this screen flips from amber "Verifying payment" to
// green "Payment received" on its own — no refresh, no email wait.
// The order URL is permanent: bookmark it, close the browser, come
// back anytime.
const POLL_MS = 10000;

function OrderConfirmationContent() {
  const searchParams = useSearchParams();
  const orderId = searchParams.get("id");
  const [order, setOrder] = useState<OrderInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [paying, setPaying] = useState(false);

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

  // ── Complete payment (unpaid online order) ──
  // Reopens Razorpay's hosted checkout with the SAME still-open
  // Razorpay order — no new order, no double charge. On success the
  // server verifies (signature + gateway status) and the poll flips
  // this page to "Payment received" automatically.
  function payNow() {
    if (!order?.razorpayOrderId || !order?.key || paying) return;
    setPaying(true);
    // Wait for checkout.js like the main checkout does — a slow
    // connection must never crash this retry button either.
    ensureRazorpay()
      .then((ready) => {
        if (!ready) {
          toast.error(
            "We couldn't load the payment window — check your connection and try again, or WhatsApp us."
          );
          setPaying(false);
          return;
        }
        const rzp = (window as any).Razorpay({
          key: order.key,
          amount: order.amount,
          currency: "INR",
          name: "HAIR LAB.",
          description: "Ancient Luxury, Handcrafted",
          image: "/logo.png",
          order_id: order.razorpayOrderId,
          notes: { internalOrderId: order.id },
          theme: { color: "#1A3D2A" },
          handler: async (response: any) => {
            try {
              const verifyRes = await fetch("/api/checkout/verify", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  orderId: order.id,
                  razorpayOrderId: response.razorpay_order_id,
                  razorpayPaymentId: response.razorpay_payment_id,
                  razorpaySignature: response.razorpay_signature,
                  paymentMethod: "online",
                }),
              });
              if (!verifyRes.ok) {
                const err = await verifyRes.json().catch(() => ({}));
                throw new Error(err.error || "Payment verification failed");
              }
              toast.success("Payment successful!");
              // Paid via this retry page → the recovery banner (if any)
              // must not linger or auto-redirect anymore.
              try {
                if (getActiveCheckout()?.orderId === order.id) {
                  clearActiveCheckout();
                }
              } catch {
                /* non-fatal */
              }
              // Instant refresh — the poll catches up anyway.
              fetch(`/api/orders/${order.id}`, { cache: "no-store" })
                .then((r) => (r.ok ? r.json() : null))
                .then((d) => d && setOrder(d))
                .catch(() => {});
            } catch (e: any) {
              toast.error(
                e.message ||
                  "We couldn't verify this payment. If money left your account it is safe — WhatsApp us."
              );
            } finally {
              setPaying(false);
            }
          },
          modal: {
            ondismiss: () => {
              setPaying(false);
              toast.info("Payment window closed — your order is saved. Tap Pay now whenever you're ready.");
            },
          },
        });
        rzp.on?.("payment.failed", (resp: any) => {
          setPaying(false);
          toast.error(
            (resp?.error?.description ? `${resp.error.description} — ` : "") +
              "no money was taken. Try another method, or WhatsApp us.",
            { duration: 7000 }
          );
        });
        rzp.open();
      })
      .catch(() => {
        setPaying(false);
        toast.error("Couldn't open the payment window. Please try again.");
      });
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
            We couldn&apos;t find this order. Please check the link in your
            order email, or WhatsApp us and we&apos;ll find it for you.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Button
              asChild
              className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full px-6 text-[11px] tracking-[0.2em] uppercase"
            >
              <a href="/">Back to home</a>
            </Button>
            <Button
              asChild
              variant="outline"
              className="bg-[#FBF6E9] border-[#2C2416]/15 text-[#2C2416] rounded-full px-6 text-[11px] tracking-[0.2em] uppercase"
            >
              <a href="https://wa.me/917673903617">WhatsApp us</a>
            </Button>
          </div>
        </div>
      </div>
    );
  }

  const isCod = order.paymentMethod === "cod";
  const journey = customerJourney(order.status, { paymentMethod: order.paymentMethod });

  // Icon per journey step — matches the step's state.
  const stepIcon = (key: string, state: string) => {
    if (state === "error") return AlertCircle;
    switch (key) {
      case "placed":
        return Check;
      case "payment":
        return state === "done" ? Check : Clock;
      case "preparing":
        return Sparkles;
      case "packed":
        return Package;
      case "shipped":
        return Truck;
      case "delivered":
        return Check;
      default:
        return Clock;
    }
  };

  const bannerColor =
    journey.banner === "issue" || journey.banner === "failed"
      ? "bg-[#B8553C]"
      : journey.banner === "verifying" || journey.banner === "incomplete"
      ? "bg-[#B8860B]"
      : "bg-[#7A8450]";
  const BannerIcon =
    journey.banner === "issue" || journey.banner === "failed"
      ? XCircle
      : journey.banner === "verifying" || journey.banner === "incomplete"
      ? Clock
      : Check;

  // "Complete payment" — only for unpaid ONLINE orders (CREATED):
  // the customer dismissed the checkout modal, the bank declined, or
  // they came back from the emailed link. One tap reopens Razorpay.
  const showPayNow =
    order.paymentMethod === "online" &&
    order.status === "CREATED" &&
    Boolean(order.razorpayOrderId) &&
    Boolean(order.key);

  return (
    <div className="min-h-screen bg-[#F4ECD8] flex items-center justify-center px-5 py-12">
      <div className="max-w-lg w-full">
        {/* Status header */}
        <div className="text-center mb-8">
          <div
            className={`inline-flex items-center justify-center w-16 h-16 rounded-full ${bannerColor} text-[#F4ECD8] mb-5 ${
              journey.banner === "verifying" ? "animate-pulse" : ""
            }`}
          >
            <BannerIcon className="h-8 w-8" strokeWidth={2} />
          </div>
          <h1 className="font-[family-name:var(--font-playfair)] text-3xl sm:text-4xl text-[#2C2416] leading-tight">
            {order.firstName ? `${order.firstName}, ` : ""}
            {journey.headline}
            <br />
            <span className="italic text-[#B8860B]">{journey.headlineAccent}</span>
          </h1>
          <p className="mt-4 text-[#2C2416]/70 leading-relaxed text-sm">
            {journey.banner === "verifying" &&
              "We've received your payment reference. Once we match it to a credit in our account, your order is confirmed and hand-blending begins — usually within a few hours. This page updates live."}
            {journey.banner === "incomplete" &&
              (isCod
                ? "Your order is saved. This page updates live."
                : order.paymentMethod === "upi"
                  ? "Your order is saved but payment is still pending. WhatsApp us and we'll help you complete it — this page updates live."
                  : "Your order is saved — one tap below completes your payment. Unpaid orders auto-cancel after 30 minutes. This page updates live.")}
            {journey.banner === "issue" &&
              "We couldn't match this payment in our account. If you've already paid, WhatsApp us with your order ID — we'll sort it out right away."}
            {journey.banner === "failed" &&
              "This order auto-cancelled because payment was never completed. Place a fresh order anytime — we kept nothing."}
            {journey.banner === "cod" &&
              "Order confirmed. Pay when it arrives (5-10 days). This page updates live."}
            {journey.banner === "paid" &&
              (isCod
                ? "Order confirmed. Pay when it arrives (5-10 days). This page updates live."
                : "Payment received. We're preparing your order now. This page updates live.")}
          </p>
        </div>

        {/* Complete payment — unpaid online orders. One tap reopens
            the Razorpay checkout (UPI / card / netbanking) with the
            same saved order; verification flips this page green. */}
        {showPayNow && (
          <div className="bg-[#1A3D2A] rounded-lg p-4 sm:p-5 mb-6">
            <p className="text-[10px] tracking-[0.3em] uppercase text-[#B8860B] mb-2 text-center">
              Complete your payment
            </p>
            <p className="text-[11px] text-[#F4ECD8]/70 text-center mb-4 leading-relaxed">
              UPI, cards, netbanking &amp; wallets — secure Razorpay checkout,
              verified instantly. On mobile your UPI app opens with the amount
              filled in; on desktop you can scan the QR.
            </p>
            <Button
              onClick={payNow}
              disabled={paying}
              className="w-full bg-[#B8860B] hover:bg-[#8C6708] text-[#F4ECD8] rounded-full py-5 text-[11px] tracking-[0.2em] uppercase"
            >
              {paying ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Opening secure checkout…
                </>
              ) : (
                <>
                  <Lock className="mr-2 h-4 w-4" />
                  Pay ₹{(order.amount / 100).toFixed(0)} now
                </>
              )}
            </Button>
            <p className="text-[10px] text-[#F4ECD8]/50 text-center mt-3">
              Order {order.id} · unpaid orders auto-cancel after 30 minutes
            </p>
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
            {(order.shipping > 0 || order.codFee > 0) && (
              <div className="pt-2 space-y-1.5 border-t border-[#2C2416]/8">
                {order.shipping > 0 && (
                  <div className="flex items-center justify-between text-xs text-[#2C2416]/60">
                    <span>Shipping</span>
                    <span>₹{(order.shipping / 100).toFixed(0)}</span>
                  </div>
                )}
                {order.codFee > 0 && (
                  <div className="flex items-center justify-between text-xs text-[#2C2416]/60">
                    <span>COD handling</span>
                    <span>₹{(order.codFee / 100).toFixed(0)}</span>
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="pt-4 border-t border-[#2C2416]/10 flex items-end justify-between">
            <div>
              <p className="text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/60">
                Total
              </p>
              <p className="text-[11px] text-[#2C2416]/50 mt-1">
                {isCod
                  ? "Pay on delivery"
                  : order.status === "CREATED"
                  ? "Payment pending"
                  : order.status === "PENDING_CONFIRMATION"
                  ? "Verifying payment"
                  : order.status === "PAYMENT_ISSUE" || order.status === "FAILED"
                  ? "Not paid"
                  : "Paid"}
              </p>
            </div>
            <span className="font-[family-name:var(--font-playfair)] text-3xl text-[#2C2416]">
              ₹{(order.amount / 100).toFixed(0)}
            </span>
          </div>
        </div>

        {/* Minimal shipping context — city + masked phone only.
            Full address stays private (visible in /admin only). */}
        <div className="bg-[#FBF6E9] rounded-sm p-5 mb-6">
          <p className="text-[10px] tracking-[0.3em] uppercase text-[#5C6B3A] mb-2">
            Shipping to
          </p>
          <p className="text-sm text-[#2C2416]/80">
            {order.shipTo || "Your saved address"}
            {order.phoneMasked ? ` · ${order.phoneMasked}` : ""}
          </p>
          <p className="text-xs text-[#2C2416]/50 mt-2">
            Tracking updates land on this page and on WhatsApp/email.
          </p>
        </div>

        {/* Live status journey */}
        <div className="bg-white rounded-sm shadow-lg shadow-[#2C2416]/8 p-6 mb-6">
          <p className="text-[10px] tracking-[0.3em] uppercase text-[#2C2416]/60 mb-5">
            Order status · updates live
          </p>
          <div className="space-y-0">
            {journey.steps.map((node, i) => {
              const isLast = i === journey.steps.length - 1;
              const Icon = stepIcon(node.key, node.state);
              return (
                <div key={node.key} className="flex gap-3">
                  {/* Rail + node */}
                  <div className="flex flex-col items-center">
                    <div
                      className={`w-8 h-8 rounded-full flex items-center justify-center flex-shrink-0 transition-colors ${
                        node.state === "done"
                          ? "bg-[#7A8450] text-[#F4ECD8]"
                          : node.state === "active"
                          ? "bg-[#B8860B] text-[#F4ECD8] animate-pulse"
                          : node.state === "error"
                          ? "bg-[#B8553C] text-[#F4ECD8]"
                          : "bg-[#2C2416]/8 text-[#2C2416]/30"
                      }`}
                    >
                      <Icon className="h-4 w-4" strokeWidth={2.2} />
                    </div>
                    {!isLast && (
                      <div
                        className={`w-0.5 flex-1 min-h-[26px] my-0.5 ${
                          node.state === "done"
                            ? "bg-[#7A8450]"
                            : node.state === "error"
                            ? "bg-[#B8553C]/40"
                            : "bg-[#2C2416]/10"
                        }`}
                      />
                    )}
                  </div>
                  {/* Label */}
                  <div className="pb-5 min-w-0">
                    <p
                      className={`text-sm leading-tight ${
                        node.state === "done"
                          ? "text-[#2C2416] font-medium"
                          : node.state === "active"
                          ? "text-[#8C6708] font-medium"
                          : node.state === "error"
                          ? "text-[#B8553C] font-medium"
                          : "text-[#2C2416]/45"
                      }`}
                    >
                      {node.label}
                    </p>
                    {node.sub && (
                      <p className="text-[11px] text-[#2C2416]/50 mt-1 leading-snug">
                        {node.sub}
                      </p>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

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
