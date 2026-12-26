import { PrismaClient } from '@prisma/client';
import { config } from 'dotenv';
config();
const db = new PrismaClient();
async function main() {
  const url = process.env.DATABASE_URL || '';
  const m = url.match(/file:([^?]*)/);
  console.log('DB is', m ? ('SQLite file: ' + m[1]) : (url.split('@')[1] || url).slice(0,40));
  const tables = await db.$queryRawUnsafe("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'");
  console.log('tables:', tables.map(t => t.name).join(', '));
  try {
    const rows = await db.$queryRawUnsafe("SELECT key, value FROM Setting");
    for (const r of rows) {
      const masked = r.key.includes('token') ? (r.value ? `${r.value.slice(0,6)}…(${r.value.length} ch)` : 'EMPTY') : r.value;
      console.log(r.key, '=', masked);
    }
  } catch (e) { console.log('Setting read:', e.message.slice(0,80)); }
}
main().catch(e => console.log('ERR:', e.message.slice(0,100))).finally(() => db.$disconnect());
