// Chargeless probe of LIVE create-order: creates an internal order +
// Razorpay order, NO payment is made. Clearly marked E2E test data.
const BASE = "https://www.hairlab.one";
const payload = {
  customerName: "E2E Probe Test",
  customerEmail: "e2e-probe@hairlab.one",
  customerPhone: "9999999999",
  shippingAddress: "E2E TEST ORDER - NOT REAL - IGNORE",
  shippingCity: "Hyderabad",
  shippingPincode: "500029",
  shippingState: "Telangana",
  paymentMethod: "online",
  items: [{ id: "mane", quantity: 1 }],
};
const t0 = Date.now();
const res = await fetch(`${BASE}/api/checkout/create-order`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});
const ms = Date.now() - t0;
const data = await res.json().catch(() => ({}));
console.log("status:", res.status, "in", ms + "ms");
// Show key id prefix only (key id is public — it ships to every browser)
const safe = { ...data };
if (safe.key) safe.key = safe.key.slice(0, 12) + "…(" + (safe.key.startsWith("rzp_live_") ? "LIVE" : safe.key.startsWith("rzp_test_") ? "TEST" : "UNKNOWN") + ")";
console.log(JSON.stringify(safe, null, 2));
