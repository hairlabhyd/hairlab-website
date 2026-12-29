// Seed the local Product table from the static catalog (matches what
// production has) so FK constraints on OrderItem are satisfied.
import { PrismaClient } from "@prisma/client";
import { readFile } from "fs/promises";
const db = new PrismaClient();
const src = await readFile("src/lib/products.ts", "utf8");
// minimal parse: extract id/slug/name/subtitle/price/volume/image/tagline/nights/accentFrom/accentTo/description
const products = [];
const blocks = src.split(/\n  \{\n/).slice(1);
for (const b of blocks) {
  const get = (k) => { const m = b.match(new RegExp(`${k}:\\s*(?:"([^"]*)"|'([^']*)'|([\\d.]+))`)); return m ? (m[1] ?? m[2] ?? m[3]) : undefined; };
  const id = get("id");
  if (!id || id.includes("string")) continue;
  products.push({
    id, slug: get("slug"), name: get("name"), subtitle: get("subtitle") || "",
    description: get("description") || "", price: parseInt(get("price") || "0"),
    volume: get("volume") || "", image: get("image") || "", tagline: get("tagline") || null,
    nights: get("nights") ? parseInt(get("nights")) : null,
    accentFrom: get("accentFrom") || "#1A3D2A", accentTo: get("accentTo") || "#7A8450",
    ingredients: "[]",
  });
}
for (const p of products) {
  await db.product.upsert({ where: { slug: p.slug }, create: p, update: p });
  console.log("seeded:", p.id, p.name);
}
await db.$disconnect();
