// Create a real CREATED order in the LOCAL DB and print the localStorage
// session JSON the recovery banner expects.
import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
await db.order.deleteMany({ where: { customerPhone: "9999600001" } });
const o = await db.order.create({ data: {
  id: "HL-RECOV1", customerName: "Recovery Test", customerEmail: "recov@hairlab.one",
  customerPhone: "9999600001", shippingAddress: "12 Test Lane", shippingCity: "Hyderabad",
  shippingPincode: "500029", shippingState: "Telangana", amount: 34800, itemsTotal: 28900,
  shipping: 5900, codFee: 0, paymentMethod: "online", status: "CREATED",
  items: { create: [{ productId: "mane", name: "Mane", price: 28900, quantity: 1 }] } } });
console.log(JSON.stringify({
  orderId: o.id, amount: o.amount,
  form: { customerName:"Recovery Test", customerEmail:"recov@hairlab.one", customerPhone:"9999600001",
    shippingAddress:"12 Test Lane", shippingCity:"Hyderabad", shippingPincode:"500029", shippingState:"Telangana" },
  items: [{ id: "mane", quantity: 1 }],
  createdAt: Date.now(),
}));
await db.$disconnect();
