// Orders backed by the database (Prisma Order model).
// Previously in-memory Map — broke on Vercel serverless (each instance had
// its own Map, so create-order on instance A then verify on instance B
// failed with "order not found"). DB storage fixes this.

import { getDb } from "./db";
import { products as staticProducts } from "./products";

export interface OrderItem {
  id: string;
  name: string;
  price: number;
  quantity: number;
}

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
  paymentMethod: "online" | "cod" | "upi";
  utr?: string;
  currency: string;
  status: "CREATED" | "PAID" | "FAILED" | "PENDING_CONFIRMATION" | "CONFIRMED" | "SHIPPED";
  createdAt: string;
  items: OrderItem[];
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
  paymentMethod?: "online" | "cod" | "upi";
}): Promise<Order> {
  const db = await getDb();
  const itemsTotal = data.items.reduce((sum, i) => sum + i.price * i.quantity, 0);

  const created = await db.order.create({
    data: {
      customerName: data.customerName,
      customerEmail: data.customerEmail,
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
  const order = await db.order.findUnique({
    where: { id },
    include: { items: true },
  });
  if (!order) return undefined;
  return toOrder(order);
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

// Founder-facing order list for /admin/orders — newest first, optional
// status filter. Used to verify manual-UPI payments before confirming.
export async function listOrders(
  status?: Order["status"],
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
    paymentMethod: (row.paymentMethod as "online" | "cod" | "upi") || "online",
    utr: row.utr ?? undefined,
    currency: row.currency || "INR",
    status: (row.status as Order["status"]) || "CREATED",
    createdAt: row.createdAt instanceof Date ? row.createdAt.toISOString() : row.createdAt,
    items: (row.items || []).map((i: any) => ({
      id: i.id,
      name: i.name,
      price: i.price,
      quantity: i.quantity,
    })),
  };
}

export { staticProducts as products };
