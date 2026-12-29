// Server-side verification of the fixed create-order logic against
// the LOCAL production server (no real payments).
const BASE = "http://localhost:3000";
const mk = (phone, email, forceNew=false) => ({
  customerName: "Local Fix Test",
  customerEmail: email,
  customerPhone: phone,
  shippingAddress: "12 Test Lane",
  shippingCity: "Hyderabad",
  shippingPincode: "500029",
  shippingState: "Telangana",
  paymentMethod: "online",
  forceNew,
  items: [{ id: "mane", quantity: 1 }],
});
const post = async (body) => {
  const r = await fetch(`${BASE}/api/checkout/create-order`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const order = async (id) => (await fetch(`${BASE}/api/orders/${id}`)).json();

const results = [];
const check = (name, ok, detail="") => { results.push({name, ok, detail}); console.log((ok?"PASS":"FAIL")+" — "+name+(detail?` (${detail})`:"")); };

// 1) Order creation works (keys are live in env? local .env has no RAZORPAY keys — expect 503 online refused OR success if keys present)
const A = await post(mk("9999800001", "fix-a@hairlab.one"));
console.log("A:", A.status, JSON.stringify(A.data).slice(0,160));
if (A.status === 503) {
  check("online refused without keys (expected on local)", true, A.data.error?.slice(0,60));
} else if (A.status === 200 && A.data.razorpayOrderId) {
  // 2) Duplicate reuse: same phone+cart → same order id
  const B = await post(mk("9999800001", "fix-a@hairlab.one"));
  check("reuse same order on retry (no duplicates)", B.data.orderId === A.data.orderId && B.data.duplicate === true, `${A.data.orderId} → ${B.data.orderId}`);

  // 3) alreadyPaid guard: simulate the webhook having marked it PAID,
  //    then re-checkout the same cart.
  const { PrismaClient } = await import("./node_modules/@prisma/client/index.js").catch(()=>({}));
  // eslint-disable-next-line
} else {
  check("create-order 200 or 503", false, "status " + A.status);
}
