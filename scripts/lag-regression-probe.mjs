// Production regression probe for the Razorpay list-API lag fix.
// Creates ONE clearly-named probe order on hairlab.one (no charge —
// Razorpay orders cost nothing to create), then immediately POSTs
// /api/checkout/verify with a FORGED signature (<1s after creation).
//
//   404 "Order not found"      → REGRESSION: the original live bug is back
//   400 "verification failed"  → PASS: order found instantly, signature
//                                correctly rejected (we cannot forge a
//                                real one without the key secret)
//
// The probe order self-expires from the founder dashboard (~40 min).
const BASE = "https://www.hairlab.one";
const stamp = String(Date.now());
const phone = "9" + stamp.slice(-9); // unique 10-digit Indian mobile → no dedupe reuse

const payload = {
  customerName: `Lag Probe ${stamp.slice(-4)}`,
  customerEmail: `lagprobe${stamp.slice(-6)}@hairlab-test.example`,
  customerPhone: phone,
  shippingAddress: "12 Probe Lane",
  shippingCity: "Hyderabad",
  shippingPincode: "500029",
  shippingState: "Telangana",
  paymentMethod: "online",
  items: [{ id: "mane", quantity: 1 }],
};

const t0 = Date.now();
const createRes = await fetch(`${BASE}/api/checkout/create-order`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify(payload),
});
const create = await createRes.json().catch(() => ({}));
const createdMs = Date.now() - t0;
console.log(`create-order : ${createRes.status} in ${createdMs}ms`);
console.log(`  orderId=${create.orderId} razorpayOrderId=${create.razorpayOrderId} duplicate=${create.duplicate}`);

if (createRes.status !== 200 || !create.razorpayOrderId) {
  console.log("FAIL: create-order did not return a Razorpay order — investigate:");
  console.log(JSON.stringify(create).slice(0, 400));
  process.exit(1);
}

// IMMEDIATE verify — inside the old ~40s list-replication lag window.
const t1 = Date.now();
const verifyRes = await fetch(`${BASE}/api/checkout/verify`, {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    orderId: create.orderId,
    razorpayOrderId: create.razorpayOrderId,
    razorpayPaymentId: "pay_FAKEPROBE000000",
    razorpaySignature: "forged_signature_probe_value",
    paymentMethod: "online",
  }),
});
const verify = await verifyRes.json().catch(() => ({}));
const verifyMs = Date.now() - t1;
console.log(`verify (t+${createdMs}ms after creation): ${verifyRes.status} in ${verifyMs}ms`);
console.log(`  body: ${JSON.stringify(verify).slice(0, 300)}`);

if (verifyRes.status === 400 && /verification failed/i.test(verify.error || "")) {
  console.log("\nPASS — order FOUND instantly (lag fix live on production).");
  console.log("      Signature correctly rejected; no false success; retry available.");
} else if (verifyRes.status === 404) {
  console.log("\nFAIL — REGRESSION: 'Order not found' inside the lag window.");
  console.log("      This is the exact original live failure (fast-paying customers).");
} else {
  console.log("\nUNEXPECTED RESPONSE — investigate above.");
}
