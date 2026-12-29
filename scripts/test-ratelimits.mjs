// Rate-limit abuse test — run against a FRESH dev server.
const BASE = "http://localhost:3000";

let passed = 0, failed = 0;
const ok = (n, c, d = "") => { c ? (passed++, console.log(`  ✅ ${n}`)) : (failed++, console.log(`  ❌ ${n} ${d}`)); };

console.log("\n══ 8. ABUSE GUARDS — rate limits ════════════════════════");
{
  // Same phone, 6 orders within an hour → 7th must 429.
  // Each request uses a DIFFERENT quantity (different total) so the
  // duplicate-order guard doesn't absorb them — we're testing the
  // phone-order counter specifically.
  const phone = "9123456780";
  let last = null;
  for (let i = 0; i < 7; i++) {
    const res = await fetch(`${BASE}/api/checkout/create-order`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customerName: "Rate Test",
        customerEmail: "rate@example.com",
        customerPhone: phone,
        shippingAddress: "1 Rate Lane",
        shippingCity: "Hyderabad",
        shippingPincode: "500029",
        shippingState: "Telangana",
        paymentMethod: "upi",
        items: [{ id: "mane", quantity: i + 1 }],
      }),
    });
    last = { i, status: res.status };
    if (i < 6) {
      ok(`order ${i + 1}/6 accepted`, res.status === 200, `status=${res.status}`);
    }
  }
  // Order 7 → 429
  ok("7th order same phone → 429 blocked", last.i === 6 && last.status === 429, `i=${last.i} status=${last.status}`);
}

console.log(`\n  ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
