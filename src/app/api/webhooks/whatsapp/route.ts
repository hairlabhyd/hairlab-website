import { NextRequest, NextResponse } from "next/server";

// ─────────────────────────────────────────────────────────────────
// WhatsApp Cloud API webhook — Meta → HAIR LAB.
//
// GET  : the webhook verification handshake. When you enter this URL +
//        verify token in the Meta dashboard, Meta calls it once with
//        hub.mode=subscribe — we echo hub.challenge back to prove the
//        endpoint is ours.
// POST : production events. Meta delivers:
//        • message statuses (sent → delivered → read / failed)
//        • inbound customer messages (replies to our order updates)
//        • template status events (approved / rejected)
//        Nothing order-critical depends on this endpoint yet — our
//        order flow SENDS template messages (token + phone-number-id
//        only). This receiver adds visibility, not correctness, so it
//        logs everything, pings Telegram for customer replies and
//        always answers 200 fast (Meta retries non-200s for hours).
//
// Values to enter in Meta (App Dashboard → WhatsApp → Configuration):
//   Callback URL : https://www.hairlab.one/api/webhooks/whatsapp
//   Verify token : the WHATSAPP_VERIFY_TOKEN below (env override wins)
// ─────────────────────────────────────────────────────────────────

// Shared secret for the handshake. Env var (Vercel) wins; the fallback
// keeps the endpoint working with zero Vercel setup.
// ROTATED 2026-12-29 — the previous token was shared in a chat; it is
// no longer valid.
const VERIFY_TOKEN =
  process.env.WHATSAPP_VERIFY_TOKEN || "hl_wbk_34e81bb2dc93c73b05064c0dbf380a0422db28c0a83b272e";

export async function GET(req: NextRequest) {
  const mode = req.nextUrl.searchParams.get("hub.mode");
  const token = req.nextUrl.searchParams.get("hub.verify_token");
  const challenge = req.nextUrl.searchParams.get("hub.challenge");

  if (mode === "subscribe" && token === VERIFY_TOKEN && challenge) {
    console.log("📱 WhatsApp webhook verified by Meta");
    return new NextResponse(challenge, {
      status: 200,
      headers: { "Content-Type": "text/plain" },
    });
  }
  return NextResponse.json({ error: "Verification failed" }, { status: 403 });
}

// Best-effort Telegram ping so the founder sees customer replies without
// watching Vercel logs. Same env vars as the order alerts.
async function pingTelegram(text: string): Promise<void> {
  const botToken = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!botToken || !chatId) return;
  try {
    await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ chat_id: chatId, text }),
    });
  } catch {
    // never block the webhook on Telegram
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();

    // WhatsApp Cloud API payload shape:
    // entry[].changes[].value.{messages,statuses,message_template_id...}
    for (const entry of body?.entry ?? []) {
      for (const change of entry?.changes ?? []) {
        const value = change?.value;

        // ── Inbound customer messages ──
        for (const msg of value?.messages ?? []) {
          const from = msg.from ?? "unknown";
          const text =
            msg.text?.body ??
            msg.button?.text ??
            msg.interactive?.button_reply?.title ??
            msg.interactive?.list_reply?.title ??
            "[non-text message]";
          const name = value?.contacts?.[0]?.profile?.name ?? "";
          console.log(`📱 WhatsApp IN from ${name} (${from}): ${text}`);
          await pingTelegram(
            `📱 WhatsApp reply — ${name || from}:\n${text}`
          );
        }

        // ── Message status updates (sent/delivered/read/failed) ──
        for (const st of value?.statuses ?? []) {
          if (st.status === "failed") {
            console.error(
              `📱 WhatsApp send FAILED to ${st.recipient_id}: ${st.errors?.[0]?.title ?? "unknown error"}`
            );
          } else {
            // delivered/read are high-volume — debug-level only
            console.log(`📱 WhatsApp ${st.status} → ${st.recipient_id}`);
          }
        }

        // ── Template status (approval / rejection) ──
        // The setup route creates the templates; this tells us if Meta
        // rejected one, which would silently stop customer updates.
        const tplEvent =
          change?.value?.message_template_id ||
          change?.value?.event ||
          change?.field === "message_template_status_update"
            ? change?.value
            : null;
        if (tplEvent && change?.field === "message_template_status_update") {
          console.log(
            `📱 Template "${value?.message_template_name}" → ${value?.event}`
          );
          if (value?.event === "REJECTED") {
            await pingTelegram(
              `⚠️ WhatsApp template "${value?.message_template_name}" was REJECTED — customer updates using it will fail.`
            );
          }
        }
      }
    }
  } catch (e) {
    // Malformed payload — log, still 200 (Meta would retry forever otherwise)
    console.error("📱 WhatsApp webhook parse error:", e);
  }

  // Always 200 — an error response makes Meta retry for up to ~a day.
  return NextResponse.json({ received: true }, { status: 200 });
}

export const runtime = "nodejs";
