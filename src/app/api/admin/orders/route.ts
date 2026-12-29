import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  listOrders,
  setOrderStatus,
  getOrder,
  todayStats,
  reconcileOrdersFromRazorpay,
  type Order,
} from "@/lib/orders";
import { notifyFounder, notifyCustomer, listNotificationLogs } from "@/lib/notify";
import type { OrderStatus } from "@/lib/order-state";

// ─────────────────────────────────────────────────────────────────
// FOUNDER DASHBOARD API — passcode-gated (same passcode as the
// existing admin modal). Actions are guarded by the order state
// machine: statuses can never skip or go backwards.
// ─────────────────────────────────────────────────────────────────

function isAuthorized(req: NextRequest): boolean {
  const provided = req.headers.get("x-admin-passcode") || "";
  const expected =
    process.env.ADMIN_PASSCODE ||
    process.env.NEXT_PUBLIC_ADMIN_PASSCODE ||
    "hairlab2026";
  return provided.length > 0 && provided === expected;
}

// GET ?view=attention | all | <STATUS> — attention is the default
// dashboard: everything that needs the founder's hands right now.
export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const view = req.nextUrl.searchParams.get("view") || "attention";
  const withLogs = req.nextUrl.searchParams.get("logs") === "1";

  // Self-heal first: this instance's /tmp DB may not know about orders
  // created (or paid) on other serverless instances. Pull the last
  // week of Razorpay orders and write through anything missing, so
  // the founder always sees the full picture. Best-effort — failures
  // never block the dashboard.
  try {
    const added = await reconcileOrdersFromRazorpay();
    if (added > 0) console.log(`🔁 Admin reconcile: +${added} order(s) from Razorpay`);
  } catch (e) {
    console.warn("⚠️ Admin reconcile failed (non-blocking):", e);
  }

  let orders: Order[] = [];
  if (view === "attention") {
    // Needs-attention set: payments to verify, payment issues to
    // chase, paid orders to prep/pack/ship, fresh unpaid orders (the
    // customer may be paying right now).
    const [pending, issues, paid, confirmed, preparing, packed, recentAll] =
      await Promise.all([
        listOrders("PENDING_CONFIRMATION", 50),
        listOrders("PAYMENT_ISSUE", 50),
        listOrders("PAID", 50),
        listOrders("CONFIRMED", 50),
        listOrders("PREPARING", 50),
        listOrders("PACKED", 50),
        listOrders(undefined, 50),
      ]);
    const recent = recentAll.filter(
      (o) =>
        o.status === "CREATED" &&
        Date.now() - new Date(o.createdAt).getTime() < 40 * 60 * 1000
    );
    const seen = new Set<string>();
    orders = [
      ...pending,
      ...issues,
      ...paid,
      ...confirmed,
      ...preparing,
      ...packed,
      ...recent,
    ]
      .filter((o) => (seen.has(o.id) ? false : (seen.add(o.id), true)))
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
  } else if (view === "all") {
    orders = await listOrders(undefined, 100);
  } else if ((["CREATED", "PENDING_CONFIRMATION", "PAID", "CONFIRMED", "PREPARING", "PACKED", "SHIPPED", "DELIVERED", "PAYMENT_ISSUE", "FAILED"] as OrderStatus[]).includes(view as OrderStatus)) {
    orders = await listOrders(view as OrderStatus, 100);
  } else {
    return NextResponse.json({ error: "Unknown view" }, { status: 400 });
  }

  const stats = await todayStats();
  const logs = withLogs ? await listNotificationLogs(30) : undefined;

  return NextResponse.json({ orders, stats, ...(logs ? { logs } : {}) });
}

const ActionSchema = z.object({
  orderId: z.string().min(1),
  action: z.enum([
    "confirm", // UTR verified → PAID ("payment received")
    "reject", // payment not found → PAYMENT_ISSUE
    "prepare", // → PREPARING
    "pack", // → PACKED
    "ship", // → SHIPPED
    "deliver", // → DELIVERED
  ]),
});

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  let parsed;
  try {
    parsed = ActionSchema.safeParse(await req.json());
  } catch {
    return NextResponse.json({ error: "Invalid JSON body" }, { status: 400 });
  }
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid payload" }, { status: 400 });
  }

  const { orderId, action } = parsed.data;
  const order = await getOrder(orderId);
  if (!order) {
    return NextResponse.json({ error: "Order not found" }, { status: 404 });
  }

  // Map the button to a state-machine transition.
  const targets: Record<typeof action, OrderStatus> = {
    confirm: "PAID",
    reject: "PAYMENT_ISSUE",
    prepare: "PREPARING",
    pack: "PACKED",
    ship: "SHIPPED",
    deliver: "DELIVERED",
  };
  const to = targets[action];

  const result = await setOrderStatus(orderId, to);
  if (!result.ok) {
    return NextResponse.json(
      { error: result.error, status: order.status },
      { status: 409 }
    );
  }
  const updated = result.order;

  // Notifications per action — exactly one set per transition, and
  // only for transitions that genuinely happened.
  try {
    if (action === "confirm") {
      // Payment verified: customer finally hears "payment received"
      // (email + WhatsApp confirmed template) + founder record ping.
      await Promise.all([
        notifyCustomer(updated, "payment_received"),
        notifyFounder(updated, "payment_verified"),
      ]);
    } else if (action === "reject") {
      await Promise.all([
        notifyCustomer(updated, "payment_issue"),
        notifyFounder(updated, "payment_rejected"),
      ]);
    } else if (action === "prepare") {
      await Promise.all([
        notifyCustomer(updated, "preparing"),
        notifyFounder(updated, "status_update"),
      ]);
    } else if (action === "pack") {
      await Promise.all([
        notifyCustomer(updated, "packed"),
        notifyFounder(updated, "status_update"),
      ]);
    } else if (action === "ship") {
      await Promise.all([
        notifyCustomer(updated, "shipped"),
        notifyFounder(updated, "status_update"),
      ]);
    } else if (action === "deliver") {
      await Promise.all([
        notifyCustomer(updated, "delivered"),
        notifyFounder(updated, "status_update"),
      ]);
    }
  } catch (e) {
    // Notification failures must not fail the status change.
    console.warn("⚠️ Notification after admin action failed:", (e as Error).message);
  }

  return NextResponse.json({ ok: true, status: updated.status });
}

export const runtime = "nodejs";
