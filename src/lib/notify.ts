// ─────────────────────────────────────────────────────────────────
// UNIFIED NOTIFICATION SYSTEM with a persistent LOG.
//
// Founder channels : Gmail (EMAIL_USER/EMAIL_PASS) + Telegram
//                    (TELEGRAM_BOT_TOKEN/TELEGRAM_CHAT_ID)
// Customer channels: Gmail + WhatsApp Cloud API templates (the 5
//                    approved utility templates only — no new
//                    template creations, no new Meta costs).
//
// EVERY send attempt is written to the NotificationLog table so the
// founder can see, in /admin, exactly what was sent, what failed
// and why. Notification failures NEVER break checkout or order
// processing — every channel is best-effort.
// ─────────────────────────────────────────────────────────────────

import { getDb } from "./db";
import { getWhatsAppConfig } from "./settings";
import type { Order } from "./orders";

const SUPPORT_PHONE = "+91 76739 03617";
const SITE_URL = "https://www.hairlab.one";
const GRAPH_VERSION = "v21.0";

// ── Notification log (survives as long as the Order DB does) ─────

export interface NotificationLogEntry {
  id: string;
  orderId: string | null;
  channel: string; // email-founder | email-customer | telegram | whatsapp | email
  event: string;
  recipient: string;
  sent: boolean;
  error: string | null;
  createdAt: string;
}

export async function logNotification(entry: {
  orderId: string | null;
  channel: string;
  event: string;
  recipient: string;
  sent: boolean;
  error?: string | null;
}): Promise<void> {
  try {
    const db = await getDb();
    await db.notificationLog.create({
      data: {
        id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
        orderId: entry.orderId,
        channel: entry.channel,
        event: entry.event,
        recipient: entry.recipient.slice(0, 120),
        sent: entry.sent,
        error: entry.error ? String(entry.error).slice(0, 500) : null,
      },
    });
  } catch (e) {
    // Logging must never break the flow.
    console.warn("⚠️ Could not write notification log:", (e as Error).message);
  }
}

export async function listNotificationLogs(limit = 40, orderId?: string) {
  const db = await getDb();
  const rows = await db.notificationLog.findMany({
    where: orderId ? { orderId } : undefined,
    orderBy: { createdAt: "desc" },
    take: limit,
  });
  return rows.map((r: any) => ({
    id: r.id,
    orderId: r.orderId,
    channel: r.channel,
    event: r.event,
    recipient: r.recipient,
    sent: r.sent,
    error: r.error,
    createdAt: r.createdAt instanceof Date ? r.createdAt.toISOString() : r.createdAt,
  }));
}

// ── Shared helpers ───────────────────────────────────────────────

function formatMoney(paise: number): string {
  return `₹${Math.round(paise / 100).toLocaleString("en-IN")}`;
}

function maskEmail(email: string): string {
  const [user, domain] = email.split("@");
  if (!domain) return email;
  return `${user.slice(0, 2)}***@${domain}`;
}

function orderItemsText(order: Order): string {
  return order.items
    .map((i) => `• ${i.name} × ${i.quantity} — ${formatMoney(i.price)}`)
    .join("\n");
}

function trackUrl(orderId: string): string {
  return `${SITE_URL}/order-confirmation?id=${orderId}`;
}

async function sendGmail(
  to: string,
  subject: string,
  text: string
): Promise<{ sent: boolean; error?: string }> {
  try {
    const emailUser = process.env.EMAIL_USER;
    const emailPass = process.env.EMAIL_PASS;
    if (!emailUser || !emailPass) {
      return { sent: false, error: "EMAIL_USER / EMAIL_PASS not set" };
    }
    const nodemailer = await import("nodemailer");
    const transporter = nodemailer.createTransport({
      service: "gmail",
      auth: { user: emailUser, pass: emailPass },
      // Hard ceilings — a stalled SMTP handshake used to hang the
      // whole checkout response for up to 60s (nodemailer defaults).
      // Notifications must NEVER block order/payment flows.
      connectionTimeout: 6000,
      greetingTimeout: 6000,
      socketTimeout: 10000,
    });
    await transporter.sendMail({
      from: `"HAIR LAB." <${emailUser}>`,
      to,
      subject,
      text,
    });
    return { sent: true };
  } catch (e: any) {
    console.error("📧 Email failed:", e.message);
    return { sent: false, error: e.message };
  }
}

async function sendTelegram(
  text: string
): Promise<{ sent: boolean; error?: string }> {
  try {
    const botToken = process.env.TELEGRAM_BOT_TOKEN;
    const chatId = process.env.TELEGRAM_CHAT_ID;
    if (!botToken || !chatId) {
      return { sent: false, error: "Telegram env vars not set" };
    }
    const res = await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text, parse_mode: "HTML" }),
      signal: AbortSignal.timeout(6000),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      throw new Error((err as any).description || `Telegram HTTP ${res.status}`);
    }
    return { sent: true };
  } catch (e: any) {
    console.error("📱 Telegram failed:", e.message);
    return { sent: false, error: e.message };
  }
}

// ── Founder notifications ────────────────────────────────────────

export type FounderEvent =
  | "new_order" // order created in the DB (any payment method)
  | "utr_submitted" // customer claimed payment + UTR reference
  | "payment_verified" // founder confirmed (logged for the record)
  | "payment_rejected" // founder rejected (logged for the record)
  | "status_update"; // founder moved the order forward (logged)

function founderOrderBlock(order: Order): string {
  return `Customer: ${order.customerName}
Phone: ${order.customerPhone}
Email: ${order.customerEmail}

📦 Products:
${orderItemsText(order)}

💰 Total: ${formatMoney(order.amount)} (${order.paymentMethod === "cod" ? "COD" : order.paymentMethod === "upi" ? "UPI Direct" : "Paid online"})
Shipping: ${order.shipping === 0 ? "FREE" : formatMoney(order.shipping)}${order.codFee > 0 ? ` + ${formatMoney(order.codFee)} COD` : ""}

📍 Ship to:
${order.shippingAddress}
${order.shippingCity}, ${order.shippingState} ${order.shippingPincode}

Order ID: ${order.id}
Placed: ${new Date(order.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" })}`;
}

export async function notifyFounder(
  order: Order,
  event: FounderEvent
): Promise<void> {
  if (event === "new_order") {
    const isUpi = order.paymentMethod === "upi";
    const isCod = order.paymentMethod === "cod";
    const subject = isUpi
      ? `🛒 New UPI order: ${order.customerName} — ${formatMoney(order.amount)} (awaiting payment)`
      : isCod
      ? `🛒 COD order: ${order.customerName} — ${formatMoney(order.amount)}`
      : `🛒 New order: ${order.customerName} — ${formatMoney(order.amount)}`;

    const emailBody = `🛒 NEW ORDER — HAIR LAB.

${founderOrderBlock(order)}

${
  isUpi
    ? `⏳ UPI order — the customer is paying right now. When they submit their UPI reference you'll get another ping with the UTR to verify.`
    : isCod
    ? `📦 COD — confirmed automatically, prepare when ready.`
    : `💳 Razorpay — payment auto-verifies via webhook when captured.`
}

Verify / manage: ${SITE_URL}/admin/orders`;

    const [emailRes, tgRes] = await Promise.all([
      sendGmail("hairlabhyd@gmail.com", subject, emailBody),
      sendTelegram(
        `🛒 <b>NEW ORDER</b> — ${order.id}\n${order.customerName} · ${formatMoney(order.amount)} · ${isUpi ? "UPI (awaiting payment)" : isCod ? "COD" : "Online"}\nManage: ${SITE_URL}/admin/orders`
      ),
    ]);
    await logNotification({ orderId: order.id, channel: "email-founder", event, recipient: "hairlabhyd@gmail.com", sent: emailRes.sent, error: emailRes.error || null });
    await logNotification({ orderId: order.id, channel: "telegram", event, recipient: "founder", sent: tgRes.sent, error: tgRes.error || null });
    return;
  }

  if (event === "utr_submitted") {
    const subject = `🔔 Verify UPI payment: ${order.customerName} — ${formatMoney(order.amount)} (UTR: ${order.utr || "not provided"})`;
    const emailBody = `🔔 UPI PAYMENT CLAIM — VERIFY BEFORE SHIPPING

${founderOrderBlock(order)}

🔑 UTR / reference submitted: ${order.utr || "(none provided — match by amount + name)"}

Check your UPI / bank app for:
• A credit of ${formatMoney(order.amount)}
• UTR matching: ${order.utr || "—"}
• From around the time above

Found it? Confirm here: ${SITE_URL}/admin/orders
Not found? Tap "Not received" — the customer gets a WhatsApp asking them to reach out.`;

    const [emailRes, tgRes] = await Promise.all([
      sendGmail("hairlabhyd@gmail.com", subject, emailBody),
      sendTelegram(
        `🔔 <b>VERIFY UPI PAYMENT</b> — ${order.id}\n${order.customerName} · ${formatMoney(order.amount)}\nUTR: <code>${order.utr || "none"}</code>\nConfirm: ${SITE_URL}/admin/orders`
      ),
    ]);
    await logNotification({ orderId: order.id, channel: "email-founder", event, recipient: "hairlabhyd@gmail.com", sent: emailRes.sent, error: emailRes.error || null });
    await logNotification({ orderId: order.id, channel: "telegram", event, recipient: "founder", sent: tgRes.sent, error: tgRes.error || null });
    return;
  }

  // Founder's own actions — logged for the record + a Telegram receipt.
  const labels: Record<string, string> = {
    payment_verified: "✅ PAYMENT VERIFIED",
    payment_rejected: "❌ PAYMENT REJECTED",
    status_update: "📦 STATUS UPDATED",
  };
  const label = labels[event] || event;
  const tgRes = await sendTelegram(
    `${label} — <b>${order.id}</b>\n${order.customerName} · ${formatMoney(order.amount)}\nStatus: ${order.status}`
  );
  await logNotification({ orderId: order.id, channel: "telegram", event, recipient: "founder", sent: tgRes.sent, error: tgRes.error || null });
}

// ── Customer notifications ───────────────────────────────────────

export type CustomerEvent =
  | "order_placed_upi" // UPI order created — pay now
  | "order_confirmed_cod" // COD order confirmed
  | "payment_verifying" // UTR received — we're verifying
  | "payment_received" // payment verified by founder or Razorpay
  | "preparing"
  | "packed"
  | "shipped"
  | "delivered"
  | "payment_issue";

// The 5 approved WhatsApp utility templates (no new template
// creations — zero new Meta costs).
type WaTemplate =
  | "hl_order_received"
  | "hl_order_confirmed"
  | "hl_order_confirmed_cod"
  | "hl_order_shipped"
  | "hl_order_payment_issue";

function normalizePhone(phone: string): string | null {
  let digits = (phone || "").replace(/\D/g, "");
  if (!digits) return null;
  if (digits.length === 10) digits = "91" + digits;
  else if (digits.length === 11 && digits.startsWith("0")) digits = "91" + digits.slice(1);
  if (digits.length !== 12 || !digits.startsWith("91")) return null;
  return digits;
}

async function sendWhatsAppTemplate(
  toPhone: string,
  templateName: WaTemplate,
  params: string[]
): Promise<{ sent: boolean; error?: string }> {
  const { token, phoneNumberId } = await getWhatsAppConfig();
  if (!token || !phoneNumberId) {
    return { sent: false, error: "WhatsApp Cloud API not configured" };
  }
  const to = normalizePhone(toPhone);
  if (!to) return { sent: false, error: "Invalid customer phone" };
  try {
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        signal: AbortSignal.timeout(8000),
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to,
          type: "template",
          template: {
            name: templateName,
            language: { code: process.env.WHATSAPP_TEMPLATE_LANG || "en" },
            components: [
              {
                type: "body",
                parameters: params.map((text) => ({ type: "text", text })),
              },
            ],
          },
        }),
      }
    );
    if (!res.ok) {
      const errBody: any = await res.json().catch(() => ({}));
      const err = errBody?.error?.message || `WhatsApp API error (HTTP ${res.status})`;
      console.error(`📱 WhatsApp template "${templateName}" to ${to} failed:`, err);
      return { sent: false, error: err };
    }
    console.log(`📱 WhatsApp sent: "${templateName}" to +${to}`);
    return { sent: true };
  } catch (e: any) {
    console.error("📱 WhatsApp send failed:", e.message);
    return { sent: false, error: e.message };
  }
}

function customerEmailFooter(): string {
  return `
Made with intention,
Sruwa Kesiraju
HAIR LAB.
hairlabhyd@gmail.com · ${SUPPORT_PHONE}
${SITE_URL}`;
}

export async function notifyCustomer(
  order: Order,
  event: CustomerEvent
): Promise<void> {
  const name = order.customerName.split(" ")[0] || "there";
  const amount = formatMoney(order.amount);
  const track = trackUrl(order.id);
  const items = orderItemsText(order);

  // Which WhatsApp template maps to this event (null = no WhatsApp
  // for this stage — email + tracking page cover it).
  let wa: { template: WaTemplate; params: string[] } | null = null;

  switch (event) {
    case "order_placed_upi":
      // No WhatsApp yet — the customer is mid-checkout on the site.
      // (Template hl_order_received fires when they submit the UTR.)
      break;

    case "order_confirmed_cod":
      wa = {
        template: "hl_order_confirmed_cod",
        params: [name, order.id, amount, track],
      };
      break;

    case "payment_verifying":
      wa = {
        template: "hl_order_received",
        params: [name, order.id, amount, track],
      };
      break;

    case "payment_received":
      wa = {
        template: "hl_order_confirmed",
        params: [name, order.id, track],
      };
      break;

    case "shipped":
      wa = {
        template: "hl_order_shipped",
        params: [name, order.id, track],
      };
      break;

    case "payment_issue":
      wa = {
        template: "hl_order_payment_issue",
        params: [name, order.id, SUPPORT_PHONE],
      };
      break;

    default:
      break; // preparing / packed / delivered — email + tracking only
  }

  // Customer email per stage.
  const emails: Record<CustomerEvent, { subject: string; body: string }> = {
    order_placed_upi: {
      subject: `HAIR LAB. — Order ${order.id} received 🍃`,
      body: `Hi ${name},

Your order is placed — one step left: pay ${amount} via UPI.

ORDER DETAILS
─────────────
Order ID: ${order.id}
Amount: ${amount} (payment pending)

PRODUCTS
─────────────
${items}

Complete your payment here (UPI app opens with the amount filled in):
${track}

Unpaid orders auto-cancel after 30 minutes.
${customerEmailFooter()}`,
    },
    order_confirmed_cod: {
      subject: `HAIR LAB. — Order ${order.id} confirmed 🍃`,
      body: `Hi ${name},

Your order is confirmed! Pay ${amount} when it arrives (5-10 days).

ORDER DETAILS
─────────────
Order ID: ${order.id}
Total (pay on delivery): ${amount}

PRODUCTS
─────────────
${items}

Track your order: ${track}
${customerEmailFooter()}`,
    },
    payment_verifying: {
      subject: `HAIR LAB. — We're verifying your payment 🍃`,
      body: `Hi ${name},

Thanks! We've received your payment reference for order ${order.id} (${amount}).

We're matching it against our UPI account now — usually done within a few hours. The moment it's verified, your order is confirmed and hand-blending begins.

Track live: ${track}
${customerEmailFooter()}`,
    },
    payment_received: {
      subject: `HAIR LAB. — Payment received, order confirmed ✅`,
      body: `Hi ${name},

Payment for order ${order.id} is verified — your order is CONFIRMED and hand-blending begins now (1-2 days).

ORDER DETAILS
─────────────
Order ID: ${order.id}
Paid: ${amount}

PRODUCTS
─────────────
${items}

Track live: ${track}
${customerEmailFooter()}`,
    },
    preparing: {
      subject: `HAIR LAB. — Your order is being prepared 🌿`,
      body: `Hi ${name},

Good things take time: order ${order.id} is being hand-blended and packed (1-2 days).

Track live: ${track}
${customerEmailFooter()}`,
    },
    packed: {
      subject: `HAIR LAB. — Your order is packed 📦`,
      body: `Hi ${name},

Order ${order.id} is packed and waiting for the courier. It ships next.

Track live: ${track}
${customerEmailFooter()}`,
    },
    shipped: {
      subject: `HAIR LAB. — Your order has shipped 🚚`,
      body: `Hi ${name},

Order ${order.id} has shipped and is arriving in 5-10 days.

Track live: ${track}
${customerEmailFooter()}`,
    },
    delivered: {
      subject: `HAIR LAB. — Delivered. Enjoy your ritual 🍃`,
      body: `Hi ${name},

Order ${order.id} has been delivered. ${order.paymentMethod === "cod" ? "If it was COD, keep the amount ready for the delivery partner / paid on handover." : ""}

We'd love to hear how it goes — a review on the product page helps other customers.

${customerEmailFooter()}`,
    },
    payment_issue: {
      subject: `HAIR LAB. — Payment issue with order ${order.id}`,
      body: `Hi ${name},

We couldn't verify the payment for order ${order.id} (${amount}) — the reference didn't match a credit in our UPI account.

If you've already paid, don't worry: WhatsApp us at ${SUPPORT_PHONE} with your order ID and payment screenshot and we'll fix it right away.

${customerEmailFooter()}`,
    },
  };

  const email = emails[event];

  const [emailRes, waRes] = await Promise.all([
    sendGmail(order.customerEmail, email.subject, email.body),
    wa
      ? sendWhatsAppTemplate(order.customerPhone, wa.template, wa.params)
      : Promise.resolve(null),
  ]);

  await logNotification({
    orderId: order.id,
    channel: "email-customer",
    event,
    recipient: maskEmail(order.customerEmail),
    sent: emailRes.sent,
    error: emailRes.error || null,
  });

  if (wa) {
    await logNotification({
      orderId: order.id,
      channel: "whatsapp",
      event,
      recipient: `+91${(order.customerPhone || "").replace(/\D/g, "").slice(-10)}`,
      sent: waRes ? waRes.sent : false,
      error: waRes ? waRes.error || null : "no template for event",
    });
  }
}
