import { PrismaClient } from "@prisma/client";
const db = new PrismaClient();
const id = process.argv[2], status = process.argv[3] || "PAID";
await db.order.update({ where: { id }, data: { status } });
console.log(id, "→", status);
await db.$disconnect();
