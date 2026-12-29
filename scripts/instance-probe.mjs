// Fire N PARALLEL create-order requests (distinct phones), then list
// all orders via the admin API. On a shared DB all N appear; on
// per-instance /tmp DBs, requests that landed on different serverless
// instances created orders only THAT instance can see.
const BASE = "https://www.hairlab.one";
const H = { "Content-Type": "application/json", "x-admin-passcode": "hairlab2026" };
const mk = (i) => ({
  customerName: `Instance Probe ${i}`,
  customerEmail: `probe${i}@hairlab.one`,
  customerPhone: `99992${String(10000 + i).slice(1)}`,
  shippingAddress: "E2E PROBE - IGNORE",
  shippingCity: "Hyderabad", shippingPincode: "500029", shippingState: "Telangana",
  paymentMethod: "online",
  items: [{ id: "ojas", quantity: 1 }],
});
const t0 = Date.now();
const results = await Promise.allSettled(
  Array.from({ length: 6 }, (_, i) =>
    fetch(`${BASE}/api/checkout/create-order`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(mk(i)),
    }).then((r) => r.json())
  )
);
const created = results.filter((r) => r.status === "fulfilled" && r.value?.orderId)
  .map((r) => r.value.orderId);
console.log("created (parallel, " + (Date.now() - t0) + "ms):", created.join(", "));

await new Promise((res) => setTimeout(res, 3000));
const list = await (await fetch(`${BASE}/api/admin/orders?view=all`, { headers: H })).json();
const visible = (list.orders || []).map((o) => o.id);
console.log("visible in admin list:", visible.join(", "));
const missing = created.filter((id) => !visible.includes(id));
console.log(missing.length === 0
  ? "ALL VISIBLE — single shared DB (theory wrong)"
  : `MISSING ${missing.length}/6: ${missing.join(", ")} — PER-INSTANCE EPHEMERAL DB CONFIRMED`);
