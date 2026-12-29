"use client";

// ─────────────────────────────────────────────────────────────────
// ACTIVE CHECKOUT SESSION — survives page reloads.
//
// WHY THIS EXISTS (reproduced live, 2026-12-29):
// On mobile, paying by UPI intent sends the customer out of the
// browser into their UPI app. Android Chrome can discard and reload
// the tab while they are away. When they came back they found the
// plain homepage: no checkout, no payment status, no way to resume —
// "returned to the same page and the payment never completed".
//
// Now, the moment an online order is created we persist it here.
// On the next page load <CheckoutRecovery/> picks it up:
//   • order PAID   → the customer paid but lost the confirmation →
//                    they are taken straight to the order page.
//   • order CREATED→ a banner offers "Complete payment" (reopens
//                    checkout prefilled — the server reuses the SAME
//                    order, so no duplicates) and "Check my order".
//   • expired/failed → the session clears itself silently.
// ─────────────────────────────────────────────────────────────────

export interface CheckoutFormState {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  shippingPincode: string;
  shippingState: string;
}

export interface ActiveCheckout {
  orderId: string;
  amount: number; // paise
  form: CheckoutFormState;
  /** Cart snapshot "id x qty" lines — so we can restore the cart if
   *  the customer somehow landed here with an empty one. */
  items: { id: string; quantity: number }[];
  createdAt: number; // Date.now()
}

const KEY = "hairlab-active-checkout";
// Matches the server: CREATED orders flip to FAILED after 30 min.
export const ACTIVE_CHECKOUT_TTL_MS = 30 * 60 * 1000;

export function saveActiveCheckout(session: ActiveCheckout): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(KEY, JSON.stringify(session));
  } catch {
    /* private mode / quota — non-fatal */
  }
}

export function getActiveCheckout(): ActiveCheckout | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ActiveCheckout;
    if (!parsed?.orderId || !parsed?.createdAt) return null;
    if (Date.now() - parsed.createdAt > ACTIVE_CHECKOUT_TTL_MS) {
      clearActiveCheckout();
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function clearActiveCheckout(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(KEY);
  } catch {
    /* non-fatal */
  }
}

/** Cross-component signal: the recovery banner asks the CartDrawer to
 *  reopen the checkout sheet with the saved details. */
export const RESUME_CHECKOUT_EVENT = "hairlab:resume-checkout";
