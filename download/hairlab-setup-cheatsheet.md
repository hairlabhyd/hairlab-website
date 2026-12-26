# HAIR LAB — Setup Cheat Sheet (zero-Vercel edition)

### You press exactly ONE button. Everything else is automatic.

Your shop is live: checkout → UPI (PhonePe opens pre-filled) → "I've Paid" → **Order Completed**; unpaid orders auto-cancel after 30 min; live tracking; admin with ship / "Not paid" buttons; Razorpay as optional cards path with VPN auto-fallback.

**Everything is now controlled from one page: `hairlab.one/admin`** — log in with your passcode, and the **System status** panel shows green lights for each part of the machine. Two rows have input boxes; that's the entire setup.

---

## Step 1 — WhatsApp token (the only button you press)

The admin panel's WhatsApp row has a **token box** and a green **"Run auto-setup"** button. One click does: number discovery + all 5 message templates created + everything saved. No Vercel, no Meta template forms, no `{{1}}` variables.

But first you need the token itself (~5 min in Meta, one-time):

1. Go to **business.facebook.com** → log in
2. Gear icon → **Business settings** → **System Users** → **Add**: name it `hairlab`, role **Admin**
3. Click the new user → **Generate token**: choose your app, set expiry **Never**, tick **whatsapp_business_messaging** + **whatsapp_business_management**
4. **Copy the token** (starts with `EAA...`) — it's shown only once

> ⚠ If your WhatsApp number isn't in Meta yet: **WhatsApp Manager → Overview → Add phone number** (register **7673903617**) — do this BEFORE generating the token, then continue.

5. Open **hairlab.one/admin** → paste the token in the WhatsApp row → press **Run auto-setup**
6. Watch the log: it finds your number, creates 5 templates, and turns the light green. Meta reviews templates in the background — usually approved within minutes.

That's WhatsApp done. Forever.

---

## Step 2 — Check your UPI row (30 seconds)

The System status panel's first row shows where customer payments land. If `hairlabhyd@okaxis` is your real UPI ID, **do nothing** — just verify it says your ID. If it's wrong, type your real UPI ID in the box right below and press **Save**. Payments immediately route to the new ID.

---

## Step 3 — Test order (5 min, the fun part)

1. On your phone, place a real order: add a jar → checkout → UPI → pay the real amount via PhonePe → tap **"I've Paid — Complete Order"**
2. Within seconds: WhatsApp confirmation lands on the order phone + tracking page flips to **Order completed** (green)
3. In /admin, press **Mark shipped** → the 🚚 WhatsApp arrives
4. Done. Every order now runs itself: customer pays → Completed → WhatsApp → Telegram pings you with name + amount → blend, pack, ship.

---

## Lights reference (troubleshooting)

| Light | Meaning | How to fix |
|---|---|---|
| **Direct UPI** | Where customer payments land | Type your VPA in the box → Save (or leave default if it's already yours) |
| **WhatsApp** | Customer updates from your number | Paste token → Run auto-setup |
| **Telegram alerts** | Your "I've Paid" claim pings | Currently env-based: @BotFather → /newbot → token + chat id → add as `TELEGRAM_BOT_TOKEN` + `TELEGRAM_CHAT_ID` in Vercel |
| **Razorpay** | Optional cards lane | Already live — key set in Vercel |
| **Email** | Order confirmation emails | Already live — set in Vercel |

Nothing here can break the shop: every notification is best-effort — a missing message never blocks a payment or an order. And auto-setup is safe to re-run anytime (templates that exist are skipped, not duplicated).
