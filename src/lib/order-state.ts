// ─────────────────────────────────────────────────────────────────
// ORDER STATE MACHINE — shared by the tracking page, the account
// page, the admin dashboard and every API route. One file so the
// customer journey never disagrees with the database.
//
// Complete journey (prepaid / UPI):
//   CREATED → PENDING_CONFIRMATION → PAID → PREPARING → PACKED
//   → SHIPPED → DELIVERED
//   (PENDING_CONFIRMATION → PAYMENT_ISSUE when the founder can't
//    verify the payment; PAYMENT_ISSUE → PAID if found later)
//
// COD journey:
//   CONFIRMED → PREPARING → PACKED → SHIPPED → DELIVERED
//
// Razorpay (auto-verified money):
//   CREATED → PAID → PREPARING → …
//
// CREATED orders that are never paid auto-expire to FAILED after
// 30 minutes (lazy expiry in lib/orders.ts).
// ─────────────────────────────────────────────────────────────────

export type OrderStatus =
  | "CREATED" // order placed, payment not claimed yet
  | "PENDING_CONFIRMATION" // customer submitted UTR — awaiting founder verification
  | "PAID" // payment verified (Razorpay signature or founder confirm)
  | "CONFIRMED" // COD order accepted (pay on delivery) — or legacy admin-confirmed
  | "PREPARING" // founder accepted — hand-blending
  | "PACKED" // packed, awaiting courier
  | "SHIPPED" // handed to courier
  | "DELIVERED" // done
  | "PAYMENT_ISSUE" // payment couldn't be verified — needs follow-up
  | "FAILED"; // never paid / expired

export const ALL_STATUSES: OrderStatus[] = [
  "CREATED",
  "PENDING_CONFIRMATION",
  "PAID",
  "CONFIRMED",
  "PREPARING",
  "PACKED",
  "SHIPPED",
  "DELIVERED",
  "PAYMENT_ISSUE",
  "FAILED",
];

// Server-enforced legal transitions. Anything not listed is rejected
// by setOrderStatus — statuses can never skip or go backwards.
const TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  CREATED: ["PENDING_CONFIRMATION", "PAID", "FAILED"],
  PENDING_CONFIRMATION: ["PAID", "PAYMENT_ISSUE", "FAILED"],
  PAID: ["PREPARING", "PACKED", "SHIPPED", "PAYMENT_ISSUE"],
  CONFIRMED: ["PREPARING", "PACKED", "SHIPPED"],
  PREPARING: ["PACKED", "SHIPPED"],
  PACKED: ["SHIPPED"],
  SHIPPED: ["DELIVERED"],
  DELIVERED: [],
  PAYMENT_ISSUE: ["PAID", "FAILED"], // founder found the credit later
  FAILED: ["PAID", "PENDING_CONFIRMATION"], // late genuine payment claims
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return (TRANSITIONS[from] || []).includes(to);
}

// Statuses that mean "money has actually landed" (used for sales
// figures and the verified-buyer review check).
export const PAID_STATUSES: OrderStatus[] = [
  "PAID",
  "CONFIRMED", // COD counts as an accepted sale (paid on delivery)
  "PREPARING",
  "PACKED",
  "SHIPPED",
  "DELIVERED",
];

export function isPaidStatus(s: OrderStatus): boolean {
  return PAID_STATUSES.includes(s);
}

// ── Customer-facing presentation ─────────────────────────────────

export interface JourneyStep {
  key: string;
  label: string;
  state: "done" | "active" | "todo" | "error";
  sub?: string;
}

export interface JourneyView {
  headline: string;
  headlineAccent: string; // brand colour for the italic second line
  banner: "incomplete" | "verifying" | "paid" | "issue" | "failed" | "cod";
  steps: JourneyStep[];
}

// The Blinkit-style stepper for the tracking page. Maps the raw DB
// status onto the customer journey the founder asked for:
// Order placed → Payment → Preparing → Packed → Shipped → Delivered.
export function customerJourney(
  status: OrderStatus,
  opts: { paymentMethod: "online" | "cod" | "upi" }
): JourneyView {
  const isCod = opts.paymentMethod === "cod";
  const payStep = (state: JourneyStep["state"], sub?: string): JourneyStep =>
    isCod
      ? {
          key: "payment",
          label: "Order confirmed — pay on delivery",
          state,
          sub,
        }
      : {
          key: "payment",
          label:
            state === "done"
              ? "Payment received"
              : state === "active"
              ? "Verifying your payment"
              : state === "error"
              ? "Payment issue"
              : "Payment pending",
          state,
          sub,
        };

  const fulfilmentSteps = (
    preparingState: JourneyStep["state"],
    packedState: JourneyStep["state"],
    shippedState: JourneyStep["state"],
    deliveredState: JourneyStep["state"]
  ): JourneyStep[] => [
    {
      key: "preparing",
      label: "Preparing — hand-blending (1-2 days)",
      state: preparingState,
    },
    { key: "packed", label: "Packed", state: packedState },
    { key: "shipped", label: "Shipped — arriving in 5-10 days", state: shippedState },
    { key: "delivered", label: "Delivered", state: deliveredState },
  ];

  const placed: JourneyStep = {
    key: "placed",
    label: "Order placed",
    state: "done",
  };

  switch (status) {
    case "CREATED":
      return {
        headline: "Order placed.",
        headlineAccent: isCod ? "Pay on delivery." : "Payment pending.",
        banner: isCod ? "cod" : "incomplete",
        steps: isCod
          ? [placed, payStep("active"), ...fulfilmentSteps("todo", "todo", "todo", "todo")]
          : [placed, payStep("active", "Tap Pay now below — UPI, card or netbanking"), ...fulfilmentSteps("todo", "todo", "todo", "todo")],
      };

    case "PENDING_CONFIRMATION":
      return {
        headline: "Order received.",
        headlineAccent: "Verifying your payment.",
        banner: "verifying",
        steps: [
          placed,
          payStep("active", "We're matching your UPI reference — usually done within a few hours"),
          ...fulfilmentSteps("todo", "todo", "todo", "todo"),
        ],
      };

    case "PAYMENT_ISSUE":
      return {
        headline: "Payment issue.",
        headlineAccent: "We couldn't verify your payment.",
        banner: "issue",
        steps: [
          placed,
          payStep("error", "If you've paid, WhatsApp us — we'll fix it right away"),
          ...fulfilmentSteps("todo", "todo", "todo", "todo"),
        ],
      };

    case "FAILED":
      return {
        headline: "Order expired.",
        headlineAccent: "Payment was never completed.",
        banner: "failed",
        steps: [
          placed,
          payStep("error", "This order auto-cancelled after 30 minutes without payment"),
          ...fulfilmentSteps("todo", "todo", "todo", "todo"),
        ],
      };

    case "PAID":
    case "CONFIRMED":
      return {
        headline: isCod ? "Order confirmed." : "Payment received.",
        headlineAccent: isCod ? "Pay when it arrives." : "Your ritual begins tonight.",
        banner: isCod ? "cod" : "paid",
        steps: [
          placed,
          payStep("done"),
          ...fulfilmentSteps("active", "todo", "todo", "todo"),
        ],
      };

    case "PREPARING":
      return {
        headline: "Payment received.",
        headlineAccent: "We're hand-blending your bottle.",
        banner: "paid",
        steps: [placed, payStep("done"), ...fulfilmentSteps("active", "todo", "todo", "todo")],
      };

    case "PACKED":
      return {
        headline: "Packed and waiting",
        headlineAccent: "for the courier.",
        banner: "paid",
        steps: [placed, payStep("done"), ...fulfilmentSteps("done", "active", "todo", "todo")],
      };

    case "SHIPPED":
      return {
        headline: "Shipped.",
        headlineAccent: "Arriving in 5-10 days.",
        banner: "paid",
        steps: [placed, payStep("done"), ...fulfilmentSteps("done", "done", "active", "todo")],
      };

    case "DELIVERED":
      return {
        headline: "Delivered.",
        headlineAccent: isCod ? "Paid on delivery — enjoy." : "Enjoy your ritual.",
        banner: "paid",
        steps: [placed, payStep("done"), ...fulfilmentSteps("done", "done", "done", "done")],
      };
  }

  // Unknown status — treat as placed.
  return {
    headline: "Order placed.",
    headlineAccent: "",
    banner: "incomplete",
    steps: [placed, payStep("todo"), ...fulfilmentSteps("todo", "todo", "todo", "todo")],
  };
}

// Short badge for the admin dashboard + account order list.
export function statusBadge(s: OrderStatus): { label: string; tone: "gold" | "green" | "red" | "grey" } {
  switch (s) {
    case "PENDING_CONFIRMATION":
      return { label: "Verify payment", tone: "gold" };
    case "PAYMENT_ISSUE":
      return { label: "Payment issue", tone: "red" };
    case "CREATED":
      return { label: "Awaiting payment", tone: "grey" };
    case "FAILED":
      return { label: "Expired / not paid", tone: "red" };
    case "PAID":
      return { label: "Paid", tone: "green" };
    case "CONFIRMED":
      return { label: "Confirmed", tone: "green" };
    case "PREPARING":
      return { label: "Preparing", tone: "green" };
    case "PACKED":
      return { label: "Packed", tone: "green" };
    case "SHIPPED":
      return { label: "Shipped", tone: "green" };
    case "DELIVERED":
      return { label: "Delivered", tone: "green" };
  }
  return { label: s, tone: "grey" };
}
