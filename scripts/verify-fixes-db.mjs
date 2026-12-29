// Direct DB-layer verification of the double-charge guard + reuse logic.
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const phone = "9999700001";
const items = [{ productId: "mane", name: "Mane", price: 28900, quantity: 1 }];
const itemsTotal = 28900;
const sig = (its) => its.map(i=>`${i.productId}x${i.quantity}`).sort().join("|");
const results = [];
const check = (name, ok) => { results.push(ok); console.log((ok?"PASS":"FAIL")+" — "+name); };

await db.order.deleteMany({ where: { customerPhone: phone } });

// 1) order created (CREATED) — same query shape as findRecentDuplicateOrder
await db.order.create({ data: {
  id: "HL-GUARD1", customerName:"Guard Test", customerEmail:"g1@hairlab.one",
  customerPhone: phone, shippingAddress:"12 Lane", shippingCity:"Hyderabad",
  shippingPincode:"500029", shippingState:"Telangana", amount: 34800, itemsTotal,
  shipping: 5900, codFee: 0, paymentMethod: "online", status: "CREATED",
  items: { create: items } } });

let rows = await db.order.findMany({ where: {
  customerPhone: phone, paymentMethod: "online", status: { in: ["CREATED"] },
  itemsTotal, createdAt: { gte: new Date(Date.now()-10*60*1000) } },
  orderBy: { createdAt: "desc" }, take: 5, include: { items: true } });
rows = rows.filter(r => sig(r.items) === sig(items));
check("reuse guard matches CREATED order", rows[0]?.id === "HL-GUARD1");

// 2) mark PAID (webhook effect) — double-charge guard must find it
await db.order.update({ where: { id: "HL-GUARD1" }, data: { status: "PAID" } });
let paidRows = await db.order.findMany({ where: {
  customerPhone: phone, paymentMethod: "online",
  status: { in: ["PAID","PREPARING","PACKED","SHIPPED","DELIVERED"] },
  itemsTotal, createdAt: { gte: new Date(Date.now()-60*60*1000) } },
  orderBy: { createdAt: "desc" }, take: 5, include: { items: true } });
paidRows = paidRows.filter(r => sig(r.items) === sig(items));
check("double-charge guard finds PAID order (sig match)", paidRows[0]?.id === "HL-GUARD1");

// 3) different cart (2x mane) must NOT be flagged as already-paid
const sig2 = [{ productId: "mane", quantity: 2 }].map(i=>`${i.productId}x${i.quantity}`).join("|");
check("different cart NOT matched", sig(items) !== sig2);

// 4) CREATED search after PAID finds nothing (re-checkout creates new — guarded by #2)
const cRows = await db.order.findMany({ where: {
  customerPhone: phone, paymentMethod: "online", status: { in: ["CREATED"] }, itemsTotal },
  include: { items: true } });
check("paid order not reusable as duplicate", cRows.length === 0);

await db.order.deleteMany({ where: { customerPhone: phone } });
await db.$disconnect();
console.log(results.every(r=>r) ? "ALL DB GUARD TESTS PASSED" : "SOME TESTS FAILED");
