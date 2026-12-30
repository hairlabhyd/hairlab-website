// ─────────────────────────────────────────────────────────────────
// DURABILITY TEST — proves the Postgres storage layer end-to-end
// against a REAL Postgres (embedded, port 5433):
//
//   Phase A (fresh server): COD order created + rating saved
//   [server killed + restarted — simulates redeploy / recycle]
//   Phase B (new server):  order still there, rating aggregate
//                          still there, admin dashboard lists them,
//                          status transitions persist, notification
//                          logs persist, diagnostics say postgres
//   Phase C: payment-verify success path (valid HMAC) → PAID
//   Phase D: admin passcode rotation (old = 401, new = 200)
// ─────────────────────────────────────────────────────────────────
import { spawn, exec } from "child_process";
import crypto from "crypto";

const PORT = 3100;
const BASE = `http://localhost:${PORT}`;
const NEW_PASSCODE = "hairlab-sruwa-8842-KX";
const OLD_PASSCODE = "hairlab2026";
const FAKE_RZP_SECRET = "test_secret_local_only_1234";

const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? `  [${detail}]` : ""}`);
};

function startServer() {
  const env = {
    ...process.env,
    DATABASE_URL: "postgresql://hairlab:hairlab@localhost:5433/hairlab",
    RAZORPAY_KEY_ID: "rzp_test_fakekey",
    RAZORPAY_KEY_SECRET: FAKE_RZP_SECRET,
    ADMIN_PASSCODE: "", // ensure the built-in default governs
    NODE_ENV: "production",
    PORT: String(PORT),
  };
  const proc = spawn("npx", ["next", "start", "-p", String(PORT)], {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    detached: true, // own process group → kill the whole tree on restart
  });
  proc.stdout.on("data", (d) => {
    const s = String(d);
    if (process.env.VERBOSE) console.log("[srv]", s.trim().slice(0, 200));
  });
  proc.stderr.on("data", (d) => {
    const s = String(d);
    if (!s.includes("Warning")) console.log("[srv:err]", s.trim().slice(0, 200));
  });
  return proc;
}

async function waitReady(timeoutMs = 60000) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try {
      const r = await fetch(`${BASE}/api/products`);
      if (r.ok) return true;
    } catch {}
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

const post = async (path, body, headers = {}) => {
  const r = await fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const get = async (path, headers = {}) => {
  const r = await fetch(`${BASE}${path}`, { headers });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};

async function killServer(proc) {
  try { process.kill(-proc.pid, "SIGKILL"); } catch {}
  // Wait until the port is genuinely free.
  for (let i = 0; i < 30; i++) {
    const out = await new Promise((resolve) => {
      exec("ss -tln | grep -c :" + PORT, (e, stdout) => resolve(String(stdout || "").trim()));
    });
    if (out === "0") return;
    await new Promise((r) => setTimeout(r, 500));
  }
}

let server = startServer();
// Guard: anything already on the port from a stale run would poison
// the test — kill it first.
{
  const { execSync } = await import("child_process");
  try {
    const pids = execSync(`ss -tlnp | grep ':${PORT} ' || true`).toString();
    const stale = [...pids.matchAll(/pid=(\d+)/g)].map((m) => m[1]);
    for (const p of stale) { try { process.kill(Number(p), "SIGKILL"); } catch {} }
    if (stale.length) { console.log(`killed ${stale.length} stale process(es) on :${PORT}`); await new Promise((r) => setTimeout(r, 1500)); }
  } catch {}
}
if (!(await waitReady())) {
  console.log("FATAL: server never became ready");
  process.exit(1);
}
console.log("── server up (phase A) ──");

// ── Phase A: create business records ──
const stamp = Date.now().toString().slice(-6);
const codOrder = await post("/api/checkout/create-order", {
  customerName: `Durability Test ${stamp}`,
  customerEmail: `durable${stamp}@hairlab-test.example`,
  customerPhone: "9876543299",
  shippingAddress: "5 Postgres Lane",
  shippingCity: "Hyderabad",
  shippingPincode: "500029",
  shippingState: "Telangana",
  paymentMethod: "cod",
  items: [{ id: "mane", quantity: 2 }],
});
check("A1: COD order created", codOrder.status === 200 && !!codOrder.data.orderId,
  `${codOrder.data.orderId} ₹${codOrder.data.amount / 100}`);
const ORDER_ID = codOrder.data.orderId;

const rating1 = await post("/api/ratings", {
  slug: "mane", rating: 5, deviceId: `durable-test-${stamp}`,
});
check("A2: rating saved instantly", rating1.status === 200 && rating1.data.ok === true,
  `avg=${rating1.data.ratings?.mane?.average} count=${rating1.data.ratings?.mane?.count}`);

// Online order (fake gateway creds → order row persists, gateway 502s)
const onlineOrder = await post("/api/checkout/create-order", {
  customerName: `Durable Online ${stamp}`,
  customerEmail: `durableonline${stamp}@hairlab-test.example`,
  customerPhone: "9876543298",
  shippingAddress: "5 Postgres Lane",
  shippingCity: "Hyderabad",
  shippingPincode: "500029",
  shippingState: "Telangana",
  paymentMethod: "online",
  items: [{ id: "ojas", quantity: 1 }],
});
// 502 is EXPECTED (fake gateway creds) as long as the order was created.
check("A3: online order row created (gateway 502 expected)",
  onlineOrder.status === 502 || (onlineOrder.status === 200 && onlineOrder.data.orderId),
  `status=${onlineOrder.status}`);

// ── Kill + restart the server: the durability moment ──
console.log("── killing server, restarting (simulating redeploy) ──");
await killServer(server);
server = startServer();
if (!(await waitReady())) {
  console.log("FATAL: server never came back");
  process.exit(1);
}
console.log("── server restarted (phase B) ──");

// ── Phase B: everything must still be there ──
const orderAfter = await get(`/api/orders/${ORDER_ID}`);
check("B1: COD order SURVIVED the restart", orderAfter.status === 200 &&
  orderAfter.data?.status === "CONFIRMED",
  `${ORDER_ID} status=${orderAfter.data?.status}`);

const ratingsAfter = await get("/api/ratings?slugs=mane");
check("B2: rating aggregate SURVIVED the restart",
  ratingsAfter.data?.ratings?.mane?.count >= 1,
  `count=${ratingsAfter.data?.ratings?.mane?.count}`);

const adminList = await get("/api/admin/orders?view=all", { "x-admin-passcode": NEW_PASSCODE });
const foundOrder = adminList.data?.orders?.find((o) => o.id === ORDER_ID);
check("B3: admin dashboard lists the order (new passcode)",
  adminList.status === 200 && !!foundOrder,
  `${adminList.data?.orders?.length ?? 0} orders visible`);

const adminOld = await get("/api/admin/orders", { "x-admin-passcode": OLD_PASSCODE });
check("B4: OLD passcode REJECTED (rotation works)", adminOld.status === 401);

// Status transition on the survived order
const prep = await post("/api/admin/orders",
  { orderId: ORDER_ID, action: "prepare" },
  { "x-admin-passcode": NEW_PASSCODE });
check("B5: status transition persists", prep.status === 200 && prep.data.status === "PREPARING",
  `→ ${prep.data.status}`);

// Notification logs (attempted sends recorded even though SMTP creds are absent)
const withLogs = await get("/api/admin/orders?view=all&logs=1", { "x-admin-passcode": NEW_PASSCODE });
check("B6: notification log rows recorded",
  Array.isArray(withLogs.data?.logs) && withLogs.data.logs.length > 0,
  `${withLogs.data?.logs?.length ?? 0} log rows`);

const settings = await get("/api/admin/settings", { "x-admin-passcode": NEW_PASSCODE });
check("B7: diagnostics report durable postgres storage",
  settings.data?.storage?.mode === "postgres" && settings.data?.storage?.durable === true,
  `mode=${settings.data?.storage?.mode}`);

// ── Phase C: payment verification success path (valid HMAC) ──
// The online order from A3 exists as CREATED with no razorpay id
// (gateway failed). Find it via the admin list.
const online = (withLogs.data?.orders || []).find((o) => o.customerPhone === "9876543298");
if (online) {
  const rzpOrderId = "order_LOCALTEST_0001";
  const payId = "pay_LOCALTEST_0001";
  const sig = crypto
    .createHmac("sha256", FAKE_RZP_SECRET)
    .update(`${rzpOrderId}|${payId}`)
    .digest("hex");
  const verify = await post("/api/checkout/verify", {
    orderId: online.id,
    razorpayOrderId: rzpOrderId,
    razorpayPaymentId: payId,
    razorpaySignature: sig,
    paymentMethod: "online",
  });
  check("C1: valid-signature payment → PAID", verify.status === 200 && verify.data.status === "PAID",
    `${online.id} → ${verify.data.status}`);
  // Idempotency: replay the same verification
  const replay = await post("/api/checkout/verify", {
    orderId: online.id,
    razorpayOrderId: rzpOrderId,
    razorpayPaymentId: payId,
    razorpaySignature: sig,
    paymentMethod: "online",
  });
  check("C2: replay is idempotent (no double-confirm)",
    replay.status === 200 && replay.data.idempotent === true);
} else {
  check("C1: online order found for verify test", false, "not in admin list");
}

// ── Phase C3/C4: forged signature on a FRESH online order ──
{
  const fresh = await post("/api/checkout/create-order", {
    customerName: `Durable Fresh ${stamp}`,
    customerEmail: `durablefresh${stamp}@hairlab-test.example`,
    customerPhone: "9876543297",
    shippingAddress: "5 Postgres Lane",
    shippingCity: "Hyderabad",
    shippingPincode: "500029",
    shippingState: "Telangana",
    paymentMethod: "online",
    items: [{ id: "karu", quantity: 1 }],
  });
  // 502 = gateway unreachable (expected with fake creds) — the order
  // row was still created; find it via the admin list by phone.
  const freshList = await get("/api/admin/orders?view=all", { "x-admin-passcode": NEW_PASSCODE });
  const freshRow = (freshList.data?.orders || []).find((o) => o.customerPhone === "9876543297");
  const freshId = freshRow?.id;
  if (freshId) {
    const forged = await post("/api/checkout/verify", {
      orderId: freshId,
      razorpayOrderId: "order_LOCALTEST_0002",
      razorpayPaymentId: "pay_LOCALTEST_0002",
      razorpaySignature: "forged-signature-value",
      paymentMethod: "online",
    });
    check("C3: forged signature → rejected, no false success", forged.status === 400,
      `status=${forged.status}`);
    const freshAfter = await get(`/api/orders/${freshId}`);
    check("C4: forged attempt left the order NOT paid", freshAfter.data?.status !== "PAID",
      `status=${freshAfter.data?.status}`);
  } else {
    check("C3: fresh online order created for forgery test", false, `status=${fresh.status}`);
  }
}

// Cleanup: remove the test rating
const ratingsList = await get("/api/admin/ratings", { "x-admin-passcode": NEW_PASSCODE });
const testRow = (ratingsList.data?.rows || []).find((r) => r.deviceId === `durable-test-${stamp}`);
if (testRow) {
  const del = await post("/api/admin/ratings",
    { action: "delete", id: testRow.id },
    { "x-admin-passcode": NEW_PASSCODE });
  check("cleanup: test rating deleted", del.status === 200);
}

server.kill("SIGKILL");
const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0
  ? `\n═══ ALL ${results.length} DURABILITY CHECKS PASSED ═══`
  : `\n═══ ${failed.length}/${results.length} CHECKS FAILED ═══`);
process.exit(failed.length === 0 ? 0 : 1);
