// ─────────────────────────────────────────────────────────────────
// CUSTOMER WHATSAPP UPDATES — official Meta WhatsApp Business Cloud API.
//
// The Blinkit experience: customers get real-time order updates on
// WhatsApp FROM the business number (7673903617) at every step:
//
//   order received → payment verified / confirmed → shipped
//   (plus a "payment issue" message when a payment can't be verified)
//
// Every message carries the live-tracking link (the page from 858e350
// that polls every 10s), so "when is it reaching" is one tap away.
//
// ACTIVATION (founder, one-time — the code waits, nothing breaks until
// these exist):
//   1. business.facebook.com → WhatsApp Accounts → add the business
//      number 7673903617 to WhatsApp Business Platform (Cloud API)
//   2. WhatsApp Manager → Message templates → create the five utility
//      templates below (category: Utility, language: English) — exact
//      texts are in the reply / repo docs. Utility templates are
//      usually approved within minutes.
//   3. Vercel env vars:
//        WHATSAPP_TOKEN             (permanent access token)
//        WHATSAPP_PHONE_NUMBER_ID   (from the WhatsApp account dashboard)
//        WHATSAPP_TEMPLATE_LANG     (optional, default "en")
//
// NOTE: business-initiated WhatsApp messages MUST use pre-approved
// templates (Meta rule) — that's why every send below is a template,
// never free-form text. Free-form only works inside a 24h window after
// the customer messages us last, which can't cover "shipped 2 days later".
// ─────────────────────────────────────────────────────────────────

const GRAPH_VERSION = "v21.0";
const SUPPORT_PHONE = "+91 76739 03617";

import { getWhatsAppConfig } from "./settings";

export type CustomerWhatsAppEvent =
  | "received" // UPI order placed, payment not yet verified
  | "confirmed" // payment verified (webhook/redirect/admin confirm)
  | "confirmed_cod" // COD order confirmed — pay on delivery
  | "shipped" // handed to courier
  | "payment_issue"; // payment couldn't be verified (admin reject)

// Meta's Cloud API wants E.164 digits without "+" in the `to` field.
// Customers type 9876543210 / +91 98765 43210 / 09876543210 — normalize all.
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
  templateName: string,
  params: string[]
): Promise<{ sent: boolean; error?: string }> {
  // Credentials come from /admin settings (DB) with env-var override —
  // see lib/settings.ts. The founder pastes the token in the admin panel.
  const { token, phoneNumberId } = await getWhatsAppConfig();

  if (!token || !phoneNumberId) {
    // Not activated yet — log loudly so the gap is visible in Vercel logs,
    // but never break the order flow because WhatsApp isn't set up.
    console.warn(
      `📱 WhatsApp not configured (WHATSAPP_TOKEN / WHATSAPP_PHONE_NUMBER_ID missing) — skipped "${templateName}" to ${toPhone}`
    );
    return { sent: false, error: "WhatsApp Cloud API not configured" };
  }

  const to = normalizePhone(toPhone);
  if (!to) {
    console.warn(`📱 WhatsApp: could not normalize customer phone "${toPhone}"`);
    return { sent: false, error: "Invalid customer phone" };
  }

  try {
    const res = await fetch(
      `https://graph.facebook.com/${GRAPH_VERSION}/${phoneNumberId}/messages`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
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
      const err =
        errBody?.error?.message || `WhatsApp API error (HTTP ${res.status})`;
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

// Fire the right template for a lifecycle event. Best-effort: the caller
// never awaits an exception — a WhatsApp hiccup must not break a payment.
export async function notifyCustomerWhatsApp(
  order: {
    customerName: string;
    customerPhone: string;
    id: string;
    amount: number;
  },
  event: CustomerWhatsAppEvent
): Promise<{ sent: boolean; error?: string }> {
  const name = order.customerName.split(" ")[0] || "there"; // first name — friendlier
  const orderNumber = order.id; // HL-XXXXXX
  const amount = `₹${Math.round(order.amount / 100)}`;
  const trackUrl = `https://www.hairlab.one/order-confirmation?id=${order.id}`;

  switch (event) {
    case "received":
      // hl_order_received: "Namaste {{1}}! 🌿 Order {{2}} is received (₹{{3}}).
      // We'll confirm it within a few hours once payment is verified.
      // Track live: {{4}} — HAIR LAB."
      return sendWhatsAppTemplate(order.customerPhone, "hl_order_received", [
        name,
        orderNumber,
        amount,
        trackUrl,
      ]);

    case "confirmed":
      // hl_order_confirmed: "Great news {{1}}! Payment for order {{2}} is
      // verified ✅ Your order is CONFIRMED and hand-blending begins now
      // (1-2 days). Track live: {{3}} — HAIR LAB."
      return sendWhatsAppTemplate(order.customerPhone, "hl_order_confirmed", [
        name,
        orderNumber,
        trackUrl,
      ]);

    case "confirmed_cod":
      // hl_order_confirmed_cod: "Namaste {{1}}! Order {{2}} is confirmed ✅
      // Pay ₹{{3}} when it arrives (5-10 days). Track live: {{4}} — HAIR LAB."
      return sendWhatsAppTemplate(order.customerPhone, "hl_order_confirmed_cod", [
        name,
        orderNumber,
        amount,
        trackUrl,
      ]);

    case "shipped":
      // hl_order_shipped: "{{1}}, order {{2}} has shipped 🚚 Arriving in
      // 5-10 days. Track live: {{3}} — HAIR LAB."
      return sendWhatsAppTemplate(order.customerPhone, "hl_order_shipped", [
        name,
        orderNumber,
        trackUrl,
      ]);

    case "payment_issue":
      // hl_order_payment_issue: "{{1}}, we couldn't verify payment for order
      // {{2}}. If you've paid, WhatsApp us at {{3}} and we'll fix it right
      // away — HAIR LAB."
      return sendWhatsAppTemplate(order.customerPhone, "hl_order_payment_issue", [
        name,
        orderNumber,
        SUPPORT_PHONE,
      ]);
  }
}
