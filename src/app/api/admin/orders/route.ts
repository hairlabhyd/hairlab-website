import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { listOrders, updateOrder, getOrder, type Order } from "@/lib/orders";
import { notifyCustomerWhatsApp } from "@/lib/whatsapp";

// Founder-only endpoints for the Blinkit-style flow: manual-UPI orders sit
// in PENDING_CONFIRMATION until the founder verifies the payment in their
// UPI app and confirms it here. Passcode-gated (same passcode as the
// existing admin modal).
function isAuthorized(req: NextRequest): boolean {
  const provided = req.headers.get("x-admin-passcode") || "";
  const expected =
    process.env.ADMIN_PASSCODE ||
    process.env.NEXT_PUBLIC_ADMIN_PASSCODE ||
    "hairlab2026";
  return provided.length > 0 && provided === expected;
}

const ActionSchema = z.object({
  orderId: z.string().min(1),
  action: z.enum(["confirm", "reject", "ship"]),
});

// Small Telegram ping so the founder has a record of the verification.
async function pingTelegram(text: string): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
    });
  } catch {
    // Telegram is best-effort; never block the admin action on it.
  }
}

export async function GET(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const statusParam = req.nextUrl.searchParams.get("status") || "";
  const valid: Order["status"][] = [
    "CREATED",
    "PAID",
    "FAILED",
    "PENDING_CONFIRMATION",
    "CONFIRMED",
    "SHIPPED",
  ];
  const status = valid.includes(statusParam as Order["status"])
    ? (statusParam as Order["status"])
    : undefined;

  const orders = await listOrders(status, 50);
  return NextResponse.json({ orders });
}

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

  if (action === "confirm") {
    await updateOrder(orderId, { status: "CONFIRMED" });
    await pingTelegram(
      `✅ PAYMENT VERIFIED — order <b>${orderId}</b>\n${order.customerName} · ₹${(order.amount / 100).toFixed(0)}\nStatus: CONFIRMED — safe to blend + ship.`
    );
    // Real-time customer WhatsApp: payment verified, order confirmed
    await notifyCustomerWhatsApp(order, "confirmed");
    return NextResponse.json({ ok: true, status: "CONFIRMED" });
  }

  // ship — blend done, handed to courier. Customer's tracking page flips
  // to "Shipped" live (it polls every 10s) + WhatsApp update.
  if (action === "ship") {
    await updateOrder(orderId, { status: "SHIPPED" });
    await pingTelegram(
      `🚚 SHIPPED — order <b>${orderId}</b>\n${order.customerName} · ₹${(order.amount / 100).toFixed(0)}\nStatus: SHIPPED — customer's tracking page updated.`
    );
    // Real-time customer WhatsApp: shipped, arriving 5-10 days
    await notifyCustomerWhatsApp(order, "shipped");
    return NextResponse.json({ ok: true, status: "SHIPPED" });
  }

  // reject — payment never landed. Order marked FAILED so it clearly
  // drops out of the queue; customer gets a WhatsApp telling them to
  // reach out if they actually paid (no silent dead end).
  await updateOrder(orderId, { status: "FAILED" });
  await pingTelegram(
    `❌ PAYMENT NOT FOUND — order <b>${orderId}</b>\n${order.customerName} · ₹${(order.amount / 100).toFixed(0)}\nStatus: FAILED. Customer phone: ${order.customerPhone}`
  );
  // Real-time customer WhatsApp: payment couldn't be verified
  await notifyCustomerWhatsApp(order, "payment_issue");
  return NextResponse.json({ ok: true, status: "FAILED" });
}

export const runtime = "nodejs";
