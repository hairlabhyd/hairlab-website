# HAIR LAB — Setup Cheat Sheet
### You push buttons, everything else is done. ~20 minutes total.

Your shop (checkout → UPI → "Order Completed" / auto-expire "Incomplete", live tracking, admin with "Not paid" veto, HL order numbers) is **already live**. What's left is turning on the notifications. Follow this sheet top to bottom.

**Your progress lights live at** `hairlab.one/admin` → log in → **System status** panel. Each step below turns a light green. Refresh the page to see it.

---

## PART 1 — WhatsApp customer updates (Meta) · ~10 min

Customers get automatic WhatsApp messages from your business number (7673903617) at every step: payment received ✅ → shipped 🚚 (plus a payment-issue rescue message when you veto a fake claim).

> Business-initiated WhatsApp must use pre-approved templates — a Meta rule. That's why we create 5 templates. Approval is usually **minutes** for this category.

### Step 1.1 — Put your number on the WhatsApp Business Platform

1. Go to **business.facebook.com** → log in with your Meta account
2. Left sidebar → **WhatsApp Accounts** → **Add** → choose **WhatsApp Business Platform (Cloud API)**
3. Register the number **7673903617** — Meta sends a verification code by SMS/call
   - If Meta says the number is already in use on the WhatsApp app, choose the **coexistence / upgrade** option it offers (your number keeps working in the app)
4. When it asks for a payment method for messaging, add one (messages cost roughly 10–15 paise each — you'll send a handful per order)

### Step 1.2 — Create the 5 templates

Go to **WhatsApp Manager → Message templates → Create template**. For EACH template below:

- **Category:** Utility · **Language:** English
- **Name:** copy the name EXACTLY (lowercase, underscores)
- **Body:** paste the text exactly — type `{{1}}`, `{{2}}`… as variables, or use the "+ Add variable" button in order
- When the form asks for **sample values**, use: `Priya`, `HL-4K7M2P`, `599`, `https://www.hairlab.one/order-confirmation?id=HL-4K7M2P` (and `+91 76739 03617` where marked)
- **Submit** → repeat for all 5

**Template 1 — Name: `hl_order_received`** (4 variables)
```
Namaste {{1}}! 🌿 Order {{2}} is received (₹{{3}}). We'll confirm it within a few hours once payment is verified. Track live: {{4}} — HAIR LAB.
```

**Template 2 — Name: `hl_order_confirmed`** (3 variables) ← fires the moment a customer taps "I've Paid"
```
Great news {{1}}! Payment for order {{2}} is verified ✅ Your order is CONFIRMED and hand-blending begins now (1-2 days). Track live: {{3}} — HAIR LAB.
```

**Template 3 — Name: `hl_order_confirmed_cod`** (4 variables)
```
Namaste {{1}}! Order {{2}} is confirmed ✅ Pay ₹{{3}} when it arrives (5-10 days). Track live: {{4}} — HAIR LAB.
```

**Template 4 — Name: `hl_order_shipped`** (3 variables) ← fires when you tap "Mark shipped" in /admin
```
{{1}}, order {{2}} has shipped 🚚 Arriving in 5-10 days. Track live: {{3}} — HAIR LAB.
```

**Template 5 — Name: `hl_order_payment_issue`** (3 variables) ← fires when you tap "Not paid" in /admin
```
{{1}}, we couldn't verify payment for order {{2}}. If you've paid, WhatsApp us at {{3}} and we'll fix it right away — HAIR LAB.
```

### Step 1.3 — Copy your 2 values

**Value A — `WHATSAPP_TOKEN`:**
1. **Business Settings** (gear icon) → **System Users** → **Add** → role **Admin**
2. Click your system user → **Generate token** → select your app → tick permissions **whatsapp_business_messaging** and **whatsapp_business_management** → set expiry **never**
3. Copy the long token (starts with `EAA...`) — paste into a note now

**Value B — `WHATSAPP_PHONE_NUMBER_ID`:**
1. **WhatsApp Manager → API Setup**
2. Copy the **Phone number ID** (a long digit string — NOT the phone number itself)

---

## PART 2 — Vercel env vars · ~3 min

Go to **vercel.com** → your **hairlab-website** project → **Settings → Environment Variables** → add each → **Save**:

| Name | Value | Where it's from |
|---|---|---|
| `WHATSAPP_TOKEN` | the `EAA...` token | Part 1.3 Value A |
| `WHATSAPP_PHONE_NUMBER_ID` | the digit string | Part 1.3 Value B |
| `HAIRLAB_UPI_ID` | your real UPI ID (e.g. `hairlabhyd@okaxis`) | your UPI/bank app — **check the /admin panel first: if "Direct UPI" already shows YOUR VPA, skip this row** |

Then: **Deployments tab** → ⋯ menu on the top deployment → **Redeploy** (env vars only apply after a redeploy).

---

## PART 3 — Verify (5 min, fun part)

1. Open **hairlab.one/admin** → log in → **System status** — every light should be **green / "Live"**
2. Place a real test order on your own phone: add a jar → checkout → UPI → pay via PhonePe → tap **"I've Paid — Complete Order"**
3. Within seconds you should get: ✅ the WhatsApp "verified" message on the same phone + the tracking page flips to **"Order completed"** green
4. In /admin, tap **"Mark shipped"** → the 🚚 WhatsApp arrives on your phone
5. Done. Every future order now runs itself: customer pays → Completed → WhatsApp → you get the Telegram ping with name + amount → blend, pack, ship.

---

## What each light means (troubleshooting)

| Light | What it gates | If it stays Off |
|---|---|---|
| **Direct UPI** | Customer payments | Payments fall back to the built-in default VPA — MUST be yours (see Part 2) |
| **Telegram alerts** | Your "I've Paid" claim pings | You're blind to new orders — set the 2 vars (BotFather bot + your chat id) |
| **WhatsApp** | Customer updates | Customers just don't get messages — the shop still runs, nothing breaks |
| **Razorpay** | Optional cards path | UPI still handles everyone; Razorpay is a bonus lane |
| **Email** | Order confirmation emails | Cosmetic — tracking page + WhatsApp cover it |

Nothing here can break the shop: every notification is best-effort — a missing/failed message never blocks a payment or an order.
