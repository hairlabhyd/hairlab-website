"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertCircle, CheckCircle2, CreditCard, X } from "lucide-react";
import {
  getActiveCheckout,
  clearActiveCheckout,
  RESUME_CHECKOUT_EVENT,
  type ActiveCheckout,
} from "@/lib/checkout-session";
import { toast } from "sonner";

// ─────────────────────────────────────────────────────────────────
// CHECKOUT RECOVERY — mounted once in the root layout.
//
// Two jobs, both born from real live failures (2026-12-29):
//
// 1. ?payment=failed / ?payment=error → the old GET /verify handler
//    bounced paying customers to the homepage with a query param
//    nothing ever read. Now they get a clear explanation instead of
//    silence, and the ugly param is stripped from the URL.
//
// 2. Active checkout session → the customer paid (or tried to), left
//    for their UPI app / refreshed / lost the tab, and came back to a
//    homepage that pretended nothing happened:
//      • PAID order   → straight to the confirmation page (once).
//      • Unpaid order → a calm banner: complete payment (same order,
//        no duplicates) or check the live order page.
// ─────────────────────────────────────────────────────────────────

const DISMISS_KEY = "hairlab-recovery-dismissed";

function formatPrice(paise: number) {
  return `₹${(paise / 100).toFixed(0)}`;
}

export function CheckoutRecovery() {
  const router = useRouter();
  const [session, setSession] = useState<ActiveCheckout | null>(null);
  const [orderStatus, setOrderStatus] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const redirectedRef = useRef(false);

  // ── 1. Explain ?payment=failed / ?payment=error (and strip it) ──
  useEffect(() => {
    if (typeof window === "undefined") return;
    const url = new URL(window.location.href);
    const payment = url.searchParams.get("payment");
    if (payment === "failed" || payment === "error") {
      toast.error(
        payment === "failed"
          ? "Your payment didn't go through — no money was taken. Your order is saved, so you can try again."
          : "We couldn't confirm your payment just now. Your order is saved — check its status from the link in your email, or try again."
      );
      url.searchParams.delete("payment");
      window.history.replaceState({}, "", url.pathname + (url.searchParams.toString() ? `?${url.searchParams}` : ""));
    }
  }, []);

  // ── 2. Recover the in-flight checkout ──
  useEffect(() => {
    const active = getActiveCheckout();
    if (!active) return;
    setSession(active);
    try {
      setDismissed(window.sessionStorage.getItem(DISMISS_KEY) === active.orderId);
    } catch {
      /* private mode */
    }

    let cancelled = false;
    const check = async () => {
      try {
        const res = await fetch(`/api/orders/${active.orderId}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          // 404 (serverless DB rotated) → nothing to recover.
          if (!cancelled) {
            clearActiveCheckout();
            setSession(null);
          }
          return;
        }
        const data = await res.json();
        if (cancelled) return;
        const s: string = data.status || "";
        setOrderStatus(s);
        if (["PAID", "CONFIRMED", "PREPARING", "PACKED", "SHIPPED", "DELIVERED"].includes(s)) {
          // They paid but never saw the confirmation — take them there
          // exactly once, then forget the session.
          clearActiveCheckout();
          if (!redirectedRef.current) {
            redirectedRef.current = true;
            router.push(`/order-confirmation?id=${active.orderId}`);
          }
          setSession(null);
        } else if (s === "FAILED" || s === "PENDING_CONFIRMATION") {
          // FAILED = expired/declined (nothing recoverable to pay);
          // PENDING_CONFIRMATION = legacy manual-UPI flow (founder
          // verifies) — the order page is the right home for it.
          if (s === "PENDING_CONFIRMATION" && !redirectedRef.current) {
            redirectedRef.current = true;
            clearActiveCheckout();
            router.push(`/order-confirmation?id=${active.orderId}`);
            setSession(null);
          } else if (s === "FAILED") {
            clearActiveCheckout();
            setSession(null);
          }
        }
        // CREATED → keep the banner alive (poll continues below).
      } catch {
        /* network blip — keep the banner; next poll retries */
      }
    };

    void check();
    const timer = setInterval(() => {
      // Stop polling once the session is gone or they redirected.
      if (!getActiveCheckout() || redirectedRef.current) {
        clearInterval(timer);
        return;
      }
      void check();
    }, 10000);

    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [router]);

  if (!session || dismissed || orderStatus === null) return null;

  function dismiss() {
    setDismissed(true);
    try {
      window.sessionStorage.setItem(DISMISS_KEY, session!.orderId);
    } catch {
      /* private mode */
    }
  }

  return (
    <div className="fixed top-0 left-0 right-0 z-[80] bg-[#1A3D2A] text-[#F4ECD8] shadow-lg">
      <div className="max-w-3xl mx-auto px-4 py-3 flex items-start gap-3">
        <AlertCircle className="h-5 w-5 mt-0.5 flex-shrink-0 text-[#B8860B]" />
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium leading-snug">
            Your order {session.orderId} ({formatPrice(session.amount)}) is saved — payment isn&apos;t
            complete yet.
          </p>
          <p className="text-[11px] text-[#F4ECD8]/70 mt-0.5">
            If you already paid, checking the order will confirm it in a moment.
          </p>
          <div className="flex flex-wrap gap-2 mt-2.5">
            <button
              onClick={() => {
                dismiss();
                window.dispatchEvent(
                  new CustomEvent(RESUME_CHECKOUT_EVENT, {
                    detail: { session },
                  })
                );
              }}
              className="inline-flex items-center gap-1.5 bg-[#B8553C] hover:bg-[#8C3A24] text-[#F4ECD8] rounded-full px-4 py-1.5 text-[11px] tracking-[0.15em] uppercase"
            >
              <CreditCard className="h-3.5 w-3.5" />
              Complete payment
            </button>
            <a
              href={`/order-confirmation?id=${session.orderId}`}
              className="inline-flex items-center gap-1.5 bg-transparent border border-[#F4ECD8]/40 hover:bg-[#F4ECD8]/10 text-[#F4ECD8] rounded-full px-4 py-1.5 text-[11px] tracking-[0.15em] uppercase"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              Check my order
            </a>
          </div>
        </div>
        <button
          onClick={dismiss}
          aria-label="Dismiss"
          className="text-[#F4ECD8]/60 hover:text-[#F4ECD8] p-1 flex-shrink-0"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  );
}
