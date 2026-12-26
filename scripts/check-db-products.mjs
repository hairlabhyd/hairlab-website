import { PrismaClient } from '@prisma/client';
import { config } from 'dotenv';
config();
const db = new PrismaClient();
try {
  const products = await db.$queryRawUnsafe("SELECT id, slug, name, subtitle, price, volume FROM Product");
  console.log(JSON.stringify(products, null, 1));
} catch (e) {
  console.log('Product table read:', e.message.slice(0, 100));
  try {
    const cols = await db.$queryRawUnsafe("PRAGMA table_info(Product)");
    console.log('Product columns:', cols.map(c => c.name).join(', '));
  } catch (e2) { console.log('no Product table:', e2.message.slice(0, 80)); }
} finally { await db.$disconnect(); }
