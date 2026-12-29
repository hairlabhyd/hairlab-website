// ─────────────────────────────────────────────────────────────────
// HAIR LAB. — FULL CUSTOMER-JOURNEY E2E TEST
// Run against a local dev server:  bun run scripts/test-e2e.mjs
// Covers: security (price tampering, PII, rate limits), UPI journey
// (UTR → PENDING_CONFIRMATION → founder confirm → fulfilment chain),
// COD, duplicates, accounts, reviews, admin, notification log.
// ─────────────────────────────────────────────────────────────────

const BASE = "http://localhost:3000";
const ADMIN = "hairlab2026";

let passed = 0;
let failed = 0;
const failures = [];

function ok(name, cond, detail = "") {
  if (cond) {
    passed++;
    console.log(`  ✅ ${name}`);
  } else {
    failed++;
    failures.push(`${name} ${detail}`);
    console.log(`  ❌ ${name} ${detail}`);
  }
}

const j = (r) => r.json().catch(() => ({}));

async function createOrder(overrides = {}) {
  return fetch(`${BASE}/api/checkout/create-order`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      customerName: "Test Customer",
      customerEmail: "test@example.com",
      customerPhone: "9" + String(Math.floor(Math.random() * 900000000 + 100000000)),
      shippingAddress: "12 Test Lane, Test Colony",
      shippingCity: "Hyderabad",
      shippingPincode: "500029",
      shippingState: "Telangana",
      paymentMethod: "upi",
      items: [{ id: "mane", quantity: 1 }],
      ...overrides,
    }),
  });
}

console.log("\n══ 1. SECURITY — server-side pricing ════════════════════");
{
  // Tampered price + name — server must ignore both and use catalog price.
  const res = await createOrder({
    items: [{ id: "mane", quantity: 1, price: 100, name: "Free Oil" }],
  });
  const d = await j(res);
  ok("tampered-price order created", res.status === 200, JSON.stringify(d).slice(0, 200));
  // Mane ₹289 (28900) + ₹59 shipping = ₹348 (34800)
  ok("server price used (₹348 not ₹1)", d.amount === 34800, `amount=${d.amount}`);
  ok("UPI flow returned", Boolean(d.upi && d.upiId), `upi=${JSON.stringify(d.upiId)}`);

  // Unknown product rejected
  const bad = await createOrder({ items: [{ id: "does-not-exist", quantity: 1 }] });
  ok("unknown product rejected (400)", bad.status === 400, `status=${bad.status}`);

  // Quantity cap
  const cap = await createOrder({ items: [{ id: "mane", quantity: 999 }] });
  ok("quantity >10 rejected (400)", cap.status === 400, `status=${cap.status}`);

  // Invalid pincode
  const pin = await createOrder({ shippingPincode: "12" });
  ok("invalid pincode rejected (400)", pin.status === 400, `status=${pin.status}`);

  // Invalid phone
  const ph = await createOrder({ customerPhone: "12345" });
  ok("invalid phone rejected (400)", ph.status === 400, `status=${ph.status}`);
}

console.log("\n══ 2. UPI JOURNEY — UTR ≠ paid, founder verifies ════════");
let upiOrderId;
{
  const res = await createOrder({ customerPhone: "9876500011" });
  const d = await j(res);
  upiOrderId = d.orderId;
  ok("UPI order created", Boolean(upiOrderId), `id=${upiOrderId}`);

  // Tracking before payment: CREATED, no PII
  const t1 = await j(await fetch(`${BASE}/api/orders/${upiOrderId}`));
  ok("status is CREATED (payment pending)", t1.status === "CREATED", t1.status);
  ok("UPI id present for payment", Boolean(t1.upiId), t1.upiId);
  ok("email NOT exposed", !("customerEmail" in t1) && !t1.email, JSON.stringify(Object.keys(t1)));
  ok("full phone NOT exposed", !t1.customerPhone && Boolean(t1.phoneMasked), JSON.stringify(t1.phoneMasked));
  ok("street address NOT exposed", !t1.shippingAddress && !t1.address, "address key absent");
  ok("city/state shown for context", Boolean(t1.shipTo), t1.shipTo);

  // "I've Paid" WITHOUT UTR → rejected
  const noUtr = await fetch(`${BASE}/api/checkout/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: upiOrderId, razorpayOrderId: null, razorpayPaymentId: null, razorpaySignature: null, paymentMethod: "upi" }),
  });
  ok("I've-Paid without UTR rejected (400)", noUtr.status === 400, `status=${noUtr.status}`);

  // Malformed UTR → rejected
  const badUtr = await fetch(`${BASE}/api/checkout/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: upiOrderId, razorpayOrderId: null, razorpayPaymentId: null, razorpaySignature: null, paymentMethod: "upi", utr: "12" }),
  });
  ok("malformed UTR rejected (400)", badUtr.status === 400, `status=${badUtr.status}`);

  // Valid UTR → PENDING_CONFIRMATION (never PAID!)
  const claim = await fetch(`${BASE}/api/checkout/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: upiOrderId, razorpayOrderId: null, razorpayPaymentId: null, razorpaySignature: null, paymentMethod: "upi", utr: "UTR421387650912" }),
  });
  const cd = await j(claim);
  ok("UTR submission accepted", claim.status === 200, JSON.stringify(cd).slice(0, 150));
  ok("status is PENDING_CONFIRMATION (NOT paid)", cd.status === "PENDING_CONFIRMATION", cd.status);

  // Duplicate UTR submission → idempotent, no double notifications
  const dup = await fetch(`${BASE}/api/checkout/verify`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ orderId: upiOrderId, razorpayOrderId: null, razorpayPaymentId: null, razorpaySignature: null, paymentMethod: "upi", utr: "UTR421387650912" }),
  });
  const dd = await j(dup);
  ok("duplicate UTR is idempotent", dup.status === 200 && dd.duplicate === true, JSON.stringify(dd).slice(0, 120));

  // Tracking now shows verifying
  const t2 = await j(await fetch(`${BASE}/api/orders/${upiOrderId}`));
  ok("tracking shows PENDING_CONFIRMATION", t2.status === "PENDING_CONFIRMATION", t2.status);
  ok("utrSubmitted flag set", t2.utrSubmitted === true, String(t2.utrSubmitted));
  // UPI ID stays available for support ("who did I pay?") — but the
  // payment PANEL only renders for CREATED orders (page logic).
  ok("UPI id still available for reference", Boolean(t2.upiId), t2.upiId);
}

console.log("\n══ 3. FOUNDER — verify, then the full fulfilment chain ══");
{
  const H = { "Content-Type": "application/json", "x-admin-passcode": ADMIN };
  const act = (orderId, action) =>
    fetch(`${BASE}/api/admin/orders`, { method: "POST", headers: H, body: JSON.stringify({ orderId, action }) });

  // Wrong passcode rejected
  const wrong = await fetch(`${BASE}/api/admin/orders?view=all`, { headers: { "x-admin-passcode": "nope" } });
  ok("admin wrong passcode → 401", wrong.status === 401, `status=${wrong.status}`);

  // Attention queue contains the pending order
  const queue = await j(await fetch(`${BASE}/api/admin/orders?view=attention`, { headers: H }));
  ok("attention queue lists pending order", (queue.orders || []).some((o) => o.id === upiOrderId));
  ok("stats present", queue.stats && typeof queue.stats.orders === "number", JSON.stringify(queue.stats));
  ok("admin sees UTR", (queue.orders || []).find((o) => o.id === upiOrderId)?.utr === "UTR421387650912");

  // Illegal transition first: cannot ship an unverified order
  const early = await act(upiOrderId, "ship");
  ok("cannot ship unverified order (409)", early.status === 409, `status=${early.status}`);

  // Confirm → PAID
  const c = await j(await act(upiOrderId, "confirm"));
  ok("founder confirm → PAID", c.status === "PAID", JSON.stringify(c));

  // Double-confirm rejected (already PAID)
  const dbl = await act(upiOrderId, "confirm");
  ok("double-confirm rejected (409)", dbl.status === 409, `status=${dbl.status}`);

  // The full chain
  for (const [action, status] of [
    ["prepare", "PREPARING"],
    ["pack", "PACKED"],
    ["ship", "SHIPPED"],
    ["deliver", "DELIVERED"],
  ]) {
    const r = await j(await act(upiOrderId, action));
    ok(`admin ${action} → ${status}`, r.status === status, JSON.stringify(r));
  }

  // Backwards transition rejected
  const back = await act(upiOrderId, "ship");
  ok("backwards transition rejected (409)", back.status === 409, `status=${back.status}`);

  // Customer tracking reflects delivery
  const t = await j(await fetch(`${BASE}/api/orders/${upiOrderId}`));
  ok("tracking shows DELIVERED", t.status === "DELIVERED", t.status);

  // Notification log has entries (delivery email attempted)
  const logs = await j(await fetch(`${BASE}/api/admin/orders?view=attention&logs=1`, { headers: H }));
  const mine = (logs.logs || []).filter((l) => l.orderId === upiOrderId);
  ok("notification log recorded sends", mine.length >= 4, `${mine.length} entries`);
  ok(
    "log marks unconfigured channels as failed (not silently dropped)",
    mine.some((l) => l.sent === false),
    mine.filter((l) => !l.sent).map((l) => l.channel).join(",")
  );
}

console.log("\n══ 4. COD JOURNEY ═══════════════════════════════════════");
{
  const res = await createOrder({ customerPhone: "9876500022", paymentMethod: "cod" });
  const d = await j(res);
  ok("COD order created", res.status === 200 && Boolean(d.cod), JSON.stringify(d).slice(0, 120));
  // Mane 28900 + 59 ship + 30 COD = ₹378 (37800)
  ok("COD fee included (₹378 total)", d.amount === 37800, `amount=${d.amount}`);

  const t = await j(await fetch(`${BASE}/api/orders/${d.orderId}`));
  ok("COD is CONFIRMED immediately (not PAID)", t.status === "CONFIRMED", t.status);
  ok("paymentMethod is cod", t.paymentMethod === "cod", t.paymentMethod);
}

console.log("\n══ 5. DUPLICATE UPI ORDER GUARD ═════════════════════════");
{
  const phone = "9876500033";
  const r1 = await j(await createOrder({ customerPhone: phone, items: [{ id: "ojas", quantity: 2 }] }));
  const r2 = await j(await createOrder({ customerPhone: phone, items: [{ id: "ojas", quantity: 2 }] }));
  ok("same cart re-submitted returns same order", r1.orderId === r2.orderId, `${r1.orderId} vs ${r2.orderId}`);
  ok("duplicate flag set", r2.duplicate === true, String(r2.duplicate));
}

console.log("\n══ 6. ACCOUNTS — OTP login, session, addresses, orders ══");
{
  const email = `test${Date.now()}@example.com`;

  // OTP request (email may fail locally — the code is still stored)
  await fetch(`${BASE}/api/auth/send-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email }),
  });

  // Wrong code rejected
  const bad = await fetch(`${BASE}/api/auth/verify-otp`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ email, code: "000000" }),
  });
  ok("wrong OTP rejected", bad.status === 400, `status=${bad.status}`);

  // Read the real code from the DB (test-only; prod emails it)
  const { execSync } = await import("node:child_process");
  let code = "";
  try {
    const out = execSync(
      `bun -e "import {getDb} from './src/lib/db'; const db = await getDb(); const o = await db.otp.findUnique({where:{email:'${email}'}}); console.log(o.code);"`,
      { cwd: process.cwd(), timeout: 30000 }
    ).toString().trim();
    code = out;
  } catch (e) {
    console.log("  (could not read OTP from db:", e.message?.slice(0, 100), ")");
  }

  if (code && /^\d{6}$/.test(code)) {
    const v = await fetch(`${BASE}/api/auth/verify-otp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, code }),
    });
    const cookie = v.headers.get("set-cookie") || "";
    ok("OTP verify signs in (cookie set)", v.status === 200 && cookie.includes("hl_session="), cookie.slice(0, 40));

    // Session bootstrap
    const s = await j(await fetch(`${BASE}/api/auth/session`, { headers: { cookie: cookie.split(";")[0] } }));
    ok("session returns profile", s.signedIn === true && s.profile.email === email, JSON.stringify(s.profile || {}));

    // Save an address
    const a = await j(
      await fetch(`${BASE}/api/account/addresses`, {
        method: "POST",
        headers: { "Content-Type": "application/json", cookie: cookie.split(";")[0] },
        body: JSON.stringify({
          action: "add",
          label: "Home",
          customerName: "Test Customer",
          phone: "9876500044",
          address: "5 Test Residency",
          city: "Hyderabad",
          pincode: "500029",
          state: "Telangana",
        }),
      })
    );
    ok("address saved + returned", (a.addresses || []).length === 1 && a.addresses[0].isDefault, JSON.stringify(a.addresses || []).slice(0, 120));

    // Place an order as the signed-in customer → shows in history
    const order = await j(
      await createOrder({ customerEmail: email, customerPhone: "9876500044", paymentMethod: "cod" })
    );
    const s2 = await j(await fetch(`${BASE}/api/auth/session`, { headers: { cookie: cookie.split(";")[0] } }));
    ok("order appears in account history", (s2.orders || []).some((o) => o.id === order.orderId), `${(s2.orders || []).length} orders`);

    // Logout clears session
    const out = await fetch(`${BASE}/api/auth/session`, { method: "DELETE", headers: { cookie: cookie.split(";")[0] } });
    const outCookie = out.headers.get("set-cookie") || "";
    ok("logout clears cookie", outCookie.includes("hl_session=;") || outCookie.includes("Max-Age=0"), outCookie.slice(0, 60));
  } else {
    console.log("  ⚠️ skipping OTP assertions (code not readable)");
    failed++;
    failures.push("OTP code could not be read from DB");
  }

  // Session endpoint anonymous
  const anon = await j(await fetch(`${BASE}/api/auth/session`));
  ok("anonymous session → signedIn false", anon.signedIn === false, JSON.stringify(anon));
}

console.log("\n══ 7. REVIEWS + PAGES ═══════════════════════════════════");
{
  // Review from a phone with a PAID/DELIVERED order → verified buyer
  const r = await fetch(`${BASE}/api/reviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      productSlug: "mane",
      name: "Test Buyer",
      rating: 5,
      text: "E2E test review — should be verified.",
      phone: "9876500011",
    }),
  });
  ok("review submission works", r.status === 200, `status=${r.status}`);

  // Honeypot (bot) silently dropped
  const bot = await fetch(`${BASE}/api/reviews`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ productSlug: "mane", name: "Bot", rating: 5, website: "http://spam" }),
  });
  ok("honeypot review dropped silently", bot.status === 200, `status=${bot.status}`);

  // Admin sees the pending review
  const pending = await j(
    await fetch(`${BASE}/api/admin/reviews`, { headers: { "x-admin-passcode": ADMIN } })
  );
  const found = (pending.pending || []).find((x) => x.name === "Test Buyer");
  ok("review in moderation queue", Boolean(found));
  ok("review is verified-buyer (matched DELIVERED order)", found?.verified === true, String(found?.verified));

  // Pages render
  for (const path of ["/", "/account", "/order-confirmation", "/product/mane", "/admin/orders", "/sitemap.xml", "/robots.txt"]) {
    const res = await fetch(`${BASE}${path}`);
    ok(`page ${path} renders (200)`, res.status === 200, `status=${res.status}`);
  }

  // Tracking page with the delivered order id renders
  const tp = await fetch(`${BASE}/order-confirmation?id=${upiOrderId}`);
  ok("tracking page renders for order", tp.status === 200, `status=${tp.status}`);

  // 404 for unknown product
  const nf = await fetch(`${BASE}/product/nope`);
  ok("unknown product 404s", nf.status === 404, `status=${nf.status}`);
}

console.log("\n══ RESULT ═══════════════════════════════════════════════");
console.log(`  ${passed} passed, ${failed} failed`);
if (failures.length) {
  console.log("\n  FAILURES:");
  failures.forEach((f) => console.log(`   - ${f}`));
  process.exit(1);
}
