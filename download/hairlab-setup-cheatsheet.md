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

---

## Step 4 — Google Search Console verification (10 min, one-time)

Your GSC screen is showing the Domain-property DNS method for `hairlab.one`. Your DNS is at **Spaceship** (spaceship.com — Namecheap's sister registrar, confirmed via your nameservers `launch1/launch2.spaceship.net`).

1. Open [spaceship.com](https://www.spaceship.com) → log in → **Domains** → click `hairlab.one`
2. Open the **Advanced DNS** (or DNSRecords) tab → **Add record**
3. Fill it in exactly:
   - **Type:** `TXT`
   - **Host:** `@` (the root — Spaceship may show it as empty or `hairlab.one.`; that's correct)
   - **Value:** `google-site-verification=bCxwKRR0P5W-I-HZyea6ol1N3v3yg1kqux_FWK-IPR8`
   - **TTL:** default (automatic / 30 min is fine)
4. Save. Wait 5–30 minutes (sometimes up to a day).
5. Back in GSC press **Verify**. Once verified, go to **Sitemaps** → in the "Add a new sitemap" field type the FULL URL: `https://www.hairlab.one/sitemap.xml` → **Submit**. (This is a Domain property, so it needs the complete URL — a bare `sitemap.xml` triggers "Invalid sitemap address".)

A Domain property verifies every subdomain and both http/https and www/non-www at once — you'll never need to re-verify. Your canonical URLs are `https://www.hairlab.one/...` (the serving domain; apex redirects there), so a Domain property covers everything cleanly.

### About the "Add platform account" banner (Instagram, TikTok, X, YouTube)

That's a brand-new GSC feature that surfaces search traffic to your social profiles. Connect **Instagram** — it's your main channel (@yourhairourlab) and takes 30 seconds: GSC → the banner → Instagram → **Add** → log into the account → authorize. Skip TikTok/X/YouTube until you actually post there; connecting a dormant account adds noise, not data.

### What was already done for you (no action needed)

- Sitemap auto-generated at `/sitemap.xml` with all 6 URLs (homepage + 5 products)
- `robots.txt` points to the sitemap
- All 5 products (incl. Resham & Neelam) live with Product JSON-LD
- IndexNow key deployed; all 6 URLs submitted (Bing + partners, `200 OK`)
- `llms.txt` live for AI answer engines (Perplexity, ChatGPT, Claude)
- Canonical-alignment fix: all URLs now `https://www.hairlab.one` (apex 308-redirects to www; canonicals previously pointed at the redirect — GSC would have flagged it)

---

## Step 5 — WhatsApp token: fix the "Please add an app" blocker in Meta Business Suite

Your screenshot shows the wall: **"In order to generate a system user access token, an app must be part of this business portfolio."** The auto-created "Conversions API System User" can't get a token until an app belongs to the portfolio. 10 minutes, one-time:

1. **Create the app.** [developers.facebook.com/apps](https://developers.facebook.com/apps) → **Create App** → use case **"Other"** → type **"Business"** → name it `HAIR LAB. WhatsApp` → create. A Business-type app is exactly what the portfolio needs; you do NOT need to submit it for review for WhatsApp Cloud API.
2. **Attach it to the portfolio.** In the app's settings you'll be asked which business portfolio it belongs to — select **Yourhairourlab** (the one from your screenshot). If not prompted: Meta Business Suite → **Settings → Business assets → Apps** (or the "Installed apps" area you saw) → **Add** → your new app.
3. **Assign the app to your system user.** Back in **Settings → System users** → click the system user (`Conversions API System User`, ID 61583170445476) → **Assign assets** → **Apps** → your `HAIR LAB. WhatsApp` app → give it **Full control / Manage app** (the "Partial access" you currently have on Pixels/Datasets is not enough to mint tokens).
4. **Generate the token.** Still on the system user → **Generate token** (or "Generate access token") → select the app → permissions: `whatsapp_business_messaging`, `whatsapp_business_management`, `business_management` → copy it **immediately** (Meta shows it only once).
5. **Paste it at [hairlab.one/admin](https://www.hairlab.one/admin)** → **Run auto-setup**. That discovers your WABA + phone number and creates all 5 message templates automatically — no dashboard digging, no typing `{{1}}` variables.

Alternative if you'd rather not create an app at all: **Settings → WhatsApp Manager** (or business.facebook.com → WhatsApp → Account) sometimes offers a **temporary 24-hour test token** — fine for a quick end-to-end test, but it expires daily, so the app path above is the durable one.

**Why this matters:** Telegram + email order alerts already work, but WhatsApp order confirmations to customers stay dark until this token is in. Nothing else is blocked on it.
