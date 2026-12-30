// ─────────────────────────────────────────────────────────────────
// INSTANT STAR RATINGS — storage + aggregation.
//
// How it works (2026-12-29 founder requirements):
//   • A customer taps 1–5 stars → saved IMMEDIATELY. No submit
//     button, no text, no approval, no manual work.
//   • One rating per product per device; the same device can update
//     its own rating at any time (upsert).
//   • Averages + counts update automatically on the storefront.
//   • The founder only VIEWS ratings (and can delete an abusive one).
//
// Storage layers:
//   1. Local DB — always written first, makes the customer's save
//      instant. When the hosted Postgres is connected (Vercel →
//      Storage), this IS the permanent store and ratings are fully
//      durable.
//   2. Durable mirror (Vercel Blob, when BLOB_READ_WRITE_TOKEN is
//      configured) — a secondary cross-instance store for the
//      pre-Postgres era. Ratings are small JSON documents merged by
//      stable id ("<slug>:<deviceId>"), so merges are idempotent.
//      Tombstones keep admin deletions sticky across merges.
//
// Durability today: Postgres (preferred) or Blob (secondary). Until
// one is connected, ratings live per-instance: they work, but a
// recycled instance can forget them. /admin shows the status.
// ─────────────────────────────────────────────────────────────────

import { getDb, usingPostgres } from "./db";
import { products } from "./products";

export interface RatingRow {
  id: string; // "<slug>:<deviceId>"
  slug: string;
  rating: number; // 1-5
  deviceId: string;
  updatedAt: number; // epoch ms
}

export interface RatingSummary {
  average: number;
  count: number;
  distribution: { 1: number; 2: number; 3: number; 4: number; 5: number };
}

const BLOB_PATHNAME = "ratings.json";
const CACHE_TTL_MS = 15_000; // in-process aggregate cache

interface DurableDoc {
  version: 1;
  ratings: RatingRow[];
  deletedIds: string[]; // tombstones — deleted ratings stay deleted
}

// ── Blob mirror (optional durable layer) ─────────────────────────

export function ratingsDurableConfigured(): boolean {
  return Boolean(process.env.BLOB_READ_WRITE_TOKEN);
}

async function readDurable(): Promise<DurableDoc | null> {
  if (!ratingsDurableConfigured()) return null;
  try {
    const { head, list } = await import("@vercel/blob");
    // Locate the blob (fixed pathname).
    const listed = await list({ prefix: BLOB_PATHNAME, limit: 5 });
    const hit = listed.blobs.find((b) => b.pathname === BLOB_PATHNAME);
    if (!hit) return null;
    const res = await fetch(hit.url, { cache: "no-store" });
    if (!res.ok) return null;
    const doc = (await res.json()) as DurableDoc;
    if (!doc || !Array.isArray(doc.ratings)) return null;
    return doc;
  } catch {
    return null;
  }
}

async function writeDurable(doc: DurableDoc): Promise<boolean> {
  if (!ratingsDurableConfigured()) return false;
  try {
    const { put } = await import("@vercel/blob");
    // Read-merge-put: idempotent by row id, so a concurrent writer can
    // only lose the OTHER writer's row — never corrupt the doc.
    await put(BLOB_PATHNAME, JSON.stringify(doc), {
      access: "public",
      allowOverwrite: true,
      addRandomSuffix: false,
    });
    return true;
  } catch {
    return false;
  }
}

// ── Local DB helpers ──────────────────────────────────────────────

function toRow(r: { id: string; productSlug: string; rating: number; deviceId: string; updatedAt: Date }): RatingRow {
  return {
    id: r.id,
    slug: r.productSlug,
    rating: r.rating,
    deviceId: r.deviceId,
    updatedAt: r.updatedAt instanceof Date ? r.updatedAt.getTime() : new Date(r.updatedAt).getTime(),
  };
}

async function readLocal(): Promise<RatingRow[]> {
  const db = await getDb();
  const rows = await db.rating.findMany({ take: 5000 });
  return rows.map(toRow);
}

// ── Merge logic ───────────────────────────────────────────────────

function mergeRows(durable: RatingRow[], local: RatingRow[], tombstones: Set<string>): RatingRow[] {
  const byId = new Map<string, RatingRow>();
  for (const r of durable) {
    if (!tombstones.has(r.id)) byId.set(r.id, r);
  }
  for (const r of local) {
    if (tombstones.has(r.id)) continue;
    const existing = byId.get(r.id);
    if (!existing || r.updatedAt > existing.updatedAt) byId.set(r.id, r);
  }
  return Array.from(byId.values());
}

// ── Aggregates (cached) ───────────────────────────────────────────

const g = globalThis as unknown as {
  __hlRatingsCache?: { at: number; data: Map<string, RatingSummary> };
};

export async function getRatingSummaries(
  slugs: string[]
): Promise<Record<string, RatingSummary>> {
  const cache = g.__hlRatingsCache;
  const now = Date.now();
  let map: Map<string, RatingSummary>;
  if (cache && now - cache.at < CACHE_TTL_MS) {
    map = cache.data;
  } else {
    const [durable, local] = await Promise.all([readDurable(), readLocal()]);
    const tombstones = new Set<string>(durable?.deletedIds || []);
    const rows = mergeRows(durable?.ratings || [], local, tombstones);
    map = new Map();
    for (const r of rows) {
      const s = map.get(r.slug) || {
        average: 0,
        count: 0,
        distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 },
      };
      s.average += r.rating;
      s.count += 1;
      s.distribution[r.rating as 1 | 2 | 3 | 4 | 5] += 1;
      map.set(r.slug, s);
    }
    for (const [slug, s] of map) s.average = s.average / s.count;
    g.__hlRatingsCache = { at: now, data: map };
  }
  const out: Record<string, RatingSummary> = {};
  for (const slug of slugs) {
    const s = map.get(slug);
    out[slug] = s
      ? { average: s.average, count: s.count, distribution: { ...s.distribution } }
      : { average: 0, count: 0, distribution: { 1: 0, 2: 0, 3: 0, 4: 0, 5: 0 } };
  }
  return out;
}

export function invalidateRatingsCache(): void {
  g.__hlRatingsCache = undefined;
}

// ── Save / update a rating ────────────────────────────────────────

export function isValidSlug(slug: string): boolean {
  return products.some((p) => p.slug === slug && !p.hidden);
}

export async function saveRating(input: {
  slug: string;
  rating: number;
  deviceId: string;
}): Promise<{ summary: RatingSummary; mine: number }> {
  const { slug, rating, deviceId } = input;
  const id = `${slug}:${deviceId}`;
  const now = new Date();

  // 1) Local upsert — instant.
  const db = await getDb();
  const existing = await db.rating.findUnique({
    where: { productSlug_deviceId: { productSlug: slug, deviceId } },
  });
  if (existing) {
    await db.rating.update({
      where: { id: existing.id },
      data: { rating, updatedAt: now },
    });
  } else {
    await db.rating.create({ data: { id, productSlug: slug, rating, deviceId } });
  }

  // 2) Durable merge — best-effort, never blocks the response path
  //    longer than the merge itself (small doc, fast put).
  if (ratingsDurableConfigured()) {
    try {
      const durable = await readDurable();
      const tombstones = new Set<string>(durable?.deletedIds || []);
      tombstones.delete(id); // re-rating after an admin delete is fine
      const rows = mergeRows(durable?.ratings || [], await readLocal(), tombstones);
      await writeDurable({
        version: 1,
        ratings: rows,
        deletedIds: Array.from(tombstones),
      });
    } catch {
      /* durable hiccup — local row already saved; next save re-merges */
    }
  }

  invalidateRatingsCache();
  const summaries = await getRatingSummaries([slug]);
  return { summary: summaries[slug], mine: rating };
}

// ── Admin: list + delete ──────────────────────────────────────────

export async function listAllRatings(): Promise<{
  rows: (RatingRow & { product: string })[];
  durable: boolean;
}> {
  const [durable, local] = await Promise.all([readDurable(), readLocal()]);
  const tombstones = new Set<string>(durable?.deletedIds || []);
  const rows = mergeRows(durable?.ratings || [], local, tombstones).sort(
    (a, b) => b.updatedAt - a.updatedAt
  );
  return {
    rows: rows.map((r) => ({
      ...r,
      product: products.find((p) => p.slug === r.slug)?.name || r.slug,
    })),
    durable: usingPostgres() || ratingsDurableConfigured(),
  };
}

export async function deleteRating(id: string): Promise<boolean> {
  const db = await getDb();
  try {
    await db.rating.delete({ where: { id } });
  } catch {
    /* row may live on another instance only */
  }
  // Tombstone in the durable doc so no instance resurrects it.
  if (ratingsDurableConfigured()) {
    try {
      const durable = await readDurable();
      const tombstones = new Set<string>(durable?.deletedIds || []);
      tombstones.add(id);
      const rows = mergeRows(
        (durable?.ratings || []).filter((r) => !tombstones.has(r.id)),
        (await readLocal()).filter((r) => !tombstones.has(r.id)),
        tombstones
      );
      await writeDurable({
        version: 1,
        ratings: rows,
        deletedIds: Array.from(tombstones).slice(-2000),
      });
    } catch {
      /* best-effort */
    }
  }
  invalidateRatingsCache();
  return true;
}

// The customer's own rating (for "you rated ★4 — tap to change").
export async function getMyRating(slug: string, deviceId: string): Promise<number | null> {
  const durable = await readDurable().catch(() => null);
  const mine = (durable?.ratings || []).find((r) => r.id === `${slug}:${deviceId}`);
  if (mine) return mine.rating;
  try {
    const db = await getDb();
    const row = await db.rating.findUnique({
      where: { productSlug_deviceId: { productSlug: slug, deviceId } },
    });
    return row?.rating ?? null;
  } catch {
    return null;
  }
}
