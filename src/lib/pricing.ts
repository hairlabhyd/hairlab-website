// ─────────────────────────────────────────────────────────────────
// SINGLE SOURCE OF TRUTH for pricing. Imported by BOTH the server
// (create-order API — the authority) and the client (cart display).
// The server always recomputes from these constants + products.ts
// prices; browser-submitted prices are never trusted.
// ─────────────────────────────────────────────────────────────────

export const SHIPPING_FREE_THRESHOLD = 79900; // ₹799 — free shipping above this
export const SHIPPING_FEE = 5900; // ₹59 (mandatory shipping below threshold)
export const COD_FEE = 3000; // ₹30 extra (only on COD)

// Order guard rails (server-enforced):
export const MAX_QTY_PER_ITEM = 10; // max units of one product per order
export const MAX_ORDER_ITEMS = 20; // max distinct line items
export const MIN_ORDER_TOTAL = 10000; // ₹100 — orders below this are rejected
export const MAX_ORDER_TOTAL = 1000000; // ₹10,000 — sanity ceiling

export interface PricedLine {
  id: string;
  quantity: number;
}

export interface Totals {
  itemsTotal: number;
  shipping: number;
  codFee: number;
  total: number;
}

export function computeTotals(
  lineTotals: { price: number; quantity: number }[],
  paymentMethod: "online" | "cod" | "upi"
): Totals {
  const itemsTotal = lineTotals.reduce(
    (sum, i) => sum + i.price * i.quantity,
    0
  );
  const shipping = itemsTotal >= SHIPPING_FREE_THRESHOLD ? 0 : SHIPPING_FEE;
  const codFee = paymentMethod === "cod" ? COD_FEE : 0;
  return { itemsTotal, shipping, codFee, total: itemsTotal + shipping + codFee };
}
