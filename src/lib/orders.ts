// Orders backed by the database (Prisma Order model).
// Previously in-memory Map — broke on Vercel serverless (each instance had
// its own Map, so create-order on instance A then verify on instance B
// failed with "order not found"). DB storage fixes this.

import { getDb } from "./db";
import { products as staticProducts } from "./products";
import {
  type OrderStatus,
  canTransition,
  isPaidStatus,
} from "./order-state";

export interface OrderItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

export type PaymentMethod = "online" | "cod" | "upi";

export interface Order {
  id: string;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  razorpaySignature: string | null;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  shippingPincode: string;
  shippingState: string;
  amount: number;
  itemsTotal: number;
  shipping: number;
  codFee: number;
  paymentMethod: PaymentMethod;
  utr?: string;
  currency: string;
  status: OrderStatus;
  createdAt: string;
  items: OrderItem[];
}

// Human-readable order numbers, Blinkit-style: HL-7K2M9X instead of a
// Prisma cuid. Alphabet excludes 0/O and 1/I so customers can read the
// number aloud without ambiguity. 32^6 ≈ 1.07B combinations — collisions
// are handled with a retry in createOrder.
const ORDER_ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ";

function generateOrderNumber(): string {
  let suffix = "";
  for (let i = 0; i < 6; i++) {
    suffix += ORDER_ALPHABET[Math.floor(Math.random() * ORDER_ALPHABET.length)];
  }
  return `HL-${suffix}`;
}

export async function createOrder(data: {
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  shippingPincode: string;
  shippingState: string;
  items: OrderItem[];
  paymentMethod?: PaymentMethod;
}): Promise<Order> {
  const db = await getDb();
  const itemsTotal = data.items.reduce((sum, i) => sum + i.price * i.quantity, 0);

  // Retry on the (vanishingly rare) duplicate HL number — the id column
  // has a unique constraint, Prisma throws P2002.
  let created: any;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      created = await db.order.create({
        data: {
          id: generateOrderNumber(),
          customerName: data.customerName,
          customerEmail: data.customerEmail.toLowerCase(),
          customerPhone: data.customerPhone,
          shippingAddress: data.shippingAddress,
          shippingCity: data.shippingCity,
          shippingPincode: data.shippingPincode,
          shippingState: data.shippingState,
          amount: itemsTotal,
          itemsTotal,
          shipping: 0,
          codFee: 0,
          paymentMethod: data.paymentMethod || "online",
          status: "CREATED",
          items: {
            create: data.items.map((i) => ({
              productId: i.id,
              name: i.name,
              price: i.price,
              quantity: i.quantity,
            })),
          },
        },
        include: { items: true },
      });
      break;
    } catch (e: any) {
      // P2002 = unique constraint violation on the generated id. Regenerate.
      if (e?.code !== "P2002" || attempt === 3) throw e;
    }
  }

  console.log(`📦 Order created: ${created.id} for ${data.customerName} - ₹${(itemsTotal / 100).toFixed(0)}`);

  return toOrder(created);
}

export async function updateOrder(
  id: string,
  updates: Partial<Order>
): Promise<Order | undefined> {
  const db = await getDb();
  try {
    const { items, id: _id, createdAt, ...scalarUpdates } = updates as any;
    const updated = await db.order.update({
      where: { id },
      data: scalarUpdates,
      include: { items: true },
    });
    return toOrder(updated);
  } catch (e: any) {
    return undefined;
  }
}

export async function getOrder(id: string): Promise<Order | undefined> {
  const db = await getDb();
  const existing = await db.order.findUnique({
    where: { id },
    include: { items: true },
  });

  // Blinkit behaviour: an unpaid order is INCOMPLETE and dies on its own.
  // CREATED orders older than 30 minutes flip to FAILED lazily on the next
  // read (tracking-page poll, admin queue, verify). Payment claims still
  // work after expiry — claim transitions allow FAILED -> PAID /
  // FAILED -> PENDING_CONFIRMATION, so a slow customer who genuinely pays
  // in the 31st minute still completes.
  if (
    existing &&
    existing.status === "CREATED" &&
    Date.now() - existing.createdAt.getTime() > 30 * 60 * 1000
  ) {
    await db.order.updateMany({
      where: { id, status: "CREATED" },
      data: { status: "FAILED" },
    });
    existing.status = "FAILED";
  }

  if (!existing) return undefined;
  return toOrder(existing);
}

// Find an order by its Razorpay order id — used by the payment webhook,
// which only ever sees Razorpay's ids, never our internal ones.
export async function getOrderByRazorpayId(
  razorpayOrderId: string
): Promise<Order | undefined> {
  const db = await getDb();
  const order = await db.order.findFirst({
    where: { razorpayOrderId },
    include: { items: true },
  });
  if (!order) return undefined;
  return toOrder(order);
}

// Atomically claim an order as PAID (Razorpay — money is verified by
// signature). The Razorpay webhook and the browser redirect race each
// other after every payment; this conditional update guarantees exactly
// ONE of them wins the transition, so notifications fire exactly once.
export async function claimOrderPaid(
  id: string,
  paymentFields: {
    razorpayOrderId?: string | null;
    razorpayPaymentId?: string | null;
    razorpaySignature?: string | null;
  }
): Promise<boolean> {
  const db = await getDb();
  const result = await db.order.updateMany({
    where: { id, status: { in: ["CREATED", "FAILED"] } },
    data: { status: "PAID", paymentMethod: "online", ...paymentFields },
  });
  return result.count === 1;
}

// Atomically move a UPI order from CREATED to PENDING_CONFIRMATION
// (customer submitted their UTR — the founder now verifies). Never
// marks the order paid: UTR submission ≠ payment. Idempotent: if the
// order is already PENDING_CONFIRMATION the UTR is refreshed and we
// return "already" so the caller skips duplicate notifications.
export async function claimOrderPaymentSubmitted(
  id: string,
  utr: string
): Promise<{ claimed: boolean; already: boolean }> {
  const db = await getDb();
  const res = await db.order.updateMany({
    where: { id, status: { in: ["CREATED", "FAILED"] } },
    data: { status: "PENDING_CONFIRMATION", paymentMethod: "upi", utr },
  });
  if (res.count === 1) return { claimed: true, already: false };

  // Already claimed? Refresh the UTR only (no state change, no re-notify).
  const refresh = await db.order.updateMany({
    where: { id, status: "PENDING_CONFIRMATION" },
    data: { utr },
  });
  if (refresh.count === 1) return { claimed: false, already: true };

  return { claimed: false, already: false }; // terminal state (paid etc.)
}

// Founder-driven status transition with server-side validation.
// Returns the updated order, or { error } when the transition is
// illegal (e.g. DELIVERED -> SHIPPED, or confirming an unpaid order).
export async function setOrderStatus(
  id: string,
  to: OrderStatus,
  extra?: Partial<Order>
): Promise<{ ok: true; order: Order } | { ok: false; error: string; order?: Order }> {
  const current = await getOrder(id);
  if (!current) return { ok: false, error: "Order not found" };

  if (current.status === to) {
    return { ok: false, error: `Order is already ${to}`, order: current };
  }
  if (!canTransition(current.status, to)) {
    return {
      ok: false,
      error: `Cannot move order from ${current.status} to ${to}`,
      order: current,
    };
  }

  const updated = await updateOrder(id, { status: to, ...extra });
  if (!updated) return { ok: false, error: "Could not update order" };
  return { ok: true, order: updated };
}

// Founder-facing order list for /admin/orders — newest first, optional
// status filter. Used to verify manual-UPI payments before confirming.
export async function listOrders(
  status?: OrderStatus,
  limit = 50
): Promise<Order[]> {
  const db = await getDb();
  const rows = await db.order.findMany({
    where: status ? { status } : undefined,
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { items: true },
  });
  return rows.map(toOrder);
}

// Duplicate-order guard: an unpaid order for the same phone with the
// same cart created in the last 10 minutes is returned as-is instead
// of creating a twin (double-taps, retries, browser refreshes,
// dismissed payment modals). Matching uses BOTH the item total and an
// items signature ("id x qty" per line) so two different carts that
// happen to cost the same (2×Ojas vs 2×Kāru) are never confused.
export async function findRecentDuplicateOrder(opts: {
  phone: string;
  paymentMethod: PaymentMethod;
  itemsTotal: number;
  itemsSignature?: string; // sorted "idxqty|idxqty" — when provided, carts must match exactly
  withinMs?: number;
  statuses?: OrderStatus[];
}): Promise<Order | undefined> {
  const db = await getDb();
  const since = new Date(Date.now() - (opts.withinMs ?? 10 * 60 * 1000));
  let rows = await db.order.findMany({
    where: {
      customerPhone: opts.phone,
      paymentMethod: opts.paymentMethod,
      status: { in: opts.statuses ?? ["CREATED"] },
      itemsTotal: opts.itemsTotal,
      createdAt: { gte: since },
    },
    orderBy: { createdAt: "desc" },
    take: 5,
    include: { items: true },
  });
  if (opts.itemsSignature) {
    const sig = (items: { productId: string; quantity: number }[]) =>
      items
        .map((i) => `${i.productId}x${i.quantity}`)
        .sort()
        .join("|");
    rows = rows.filter((r: any) => sig(r.items || []) === opts.itemsSignature);
  }
  return rows[0] ? toOrder(rows[0]) : undefined;
}

// Double-charge guard: a recently PAID order for the same phone and
// the same exact cart. Scenario: the customer paid, Android Chrome
// discarded the tab while they were in their UPI app, they came back
// to a homepage that showed no confirmation — so they re-checked-out
// the same cart. Without this check the duplicate guard above (which
// only matches CREATED) would let a SECOND order be created and paid.
// The create-order API uses this to answer "alreadyPaid" instead.
export async function findRecentPaidOrder(opts: {
  phone: string;
  itemsTotal: number;
  itemsSignature?: string;
  withinMs?: number; // default 60 minutes
}): Promise<Order | undefined> {
  const db = await getDb();
  const since = new Date(Date.now() - (opts.withinMs ?? 60 * 60 * 1000));
  let rows = await db.order.findMany({
    where: {
      customerPhone: opts.phone,
      paymentMethod: "online",
      status: { in: ["PAID", "PREPARING", "PACKED", "SHIPPED", "DELIVERED"] },
      itemsTotal: opts.itemsTotal,
      createdAt: { gte: since },
    },
    orderBy: { createdAt: "desc" },
    take: 5,
    include: { items: true },
  });
  if (opts.itemsSignature) {
    const sig = (items: { productId: string; quantity: number }[]) =>
      items
        .map((i) => `${i.productId}x${i.quantity}`)
        .sort()
        .join("|");
    rows = rows.filter((r: any) => sig(r.items || []) === opts.itemsSignature);
  }
  return rows[0] ? toOrder(rows[0]) : undefined;
}

// Count recent orders for a phone (abuse guard on create-order).
export async function countRecentOrdersForPhone(
  phone: string,
  withinMs: number
): Promise<number> {
  const db = await getDb();
  const since = new Date(Date.now() - withinMs);
  return db.order.count({
    where: { customerPhone: phone, createdAt: { gte: since } },
  });
}

// Today's stats for the admin dashboard (Asia/Kolkata day boundary).
export async function todayStats(): Promise<{
  orders: number;
  sales: number; // verified money received today (paise)
  pendingVerification: number;
  toShip: number;
}> {
  const db = await getDb();
  const now = new Date();
  // IST is UTC+5:30 — compute today's 00:00 IST as a UTC instant.
  const istOffsetMs = 5.5 * 60 * 60 * 1000;
  const istNow = new Date(now.getTime() + istOffsetMs);
  const istMidnight = new Date(
    Date.UTC(istNow.getUTCFullYear(), istNow.getUTCMonth(), istNow.getUTCDate())
  );
  const since = new Date(istMidnight.getTime() - istOffsetMs);

  const [ordersToday, paidAgg, pendingVerification, toShip] = await Promise.all([
    db.order.count({ where: { createdAt: { gte: since } } }),
    db.order.aggregate({
      where: {
        createdAt: { gte: since },
        status: { in: ["PAID", "CONFIRMED", "PREPARING", "PACKED", "SHIPPED", "DELIVERED"] },
      },
      _sum: { amount: true },
    }),
    db.order.count({ where: { status: "PENDING_CONFIRMATION" } }),
    db.order.count({
      where: { status: { in: ["PAID", "CONFIRMED", "PREPARING", "PACKED"] } },
    }),
  ]);

  return {
    orders: ordersToday,
    sales: paidAgg._sum.amount || 0,
    pendingVerification,
    toShip,
  };
}

function toOrder(row: any): Order {
  return {
    id: row.id,
    razorpayOrderId: row.razorpayOrderId,
    razorpayPaymentId: row.razorpayPaymentId,
    razorpaySignature: row.razorpaySignature,
    customerName: row.customerName,
    customerEmail: row.customerEmail,
    customerPhone: row.customerPhone,
    shippingAddress: row.shippingAddress,
    shippingCity: row.shippingCity,
    shippingPincode: row.shippingPincode,
    shippingState: row.shippingState,
    amount: row.amount,
    itemsTotal: row.itemsTotal ?? 0,
    shipping: row.shipping ?? 0,
    codFee: row.codFee ?? 0,
    paymentMethod: (row.paymentMethod as PaymentMethod) || "online",
    utr: row.utr ?? undefined,
    currency: row.currency || "INR",
    status: (row.status as OrderStatus) || "CREATED",
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    items: (row.items || []).map((i: any) => ({
      id: i.id,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
    })),
  };
}

export { staticProducts as products, isPaidStatus };
