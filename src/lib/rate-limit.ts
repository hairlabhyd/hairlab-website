// ─────────────────────────────────────────────────────────────────
// RATE LIMITING — two layers:
//
// 1. In-memory sliding window (per serverless instance). Stops
//    burst abuse instantly. Instances recycle often on Vercel, so
//    this is best-effort — good enough for bursts.
// 2. DB-backed checks at the order level (same-phone recent orders)
//    which survive instance recycling — see create-order route.
// ─────────────────────────────────────────────────────────────────

const buckets = new Map<string, number[]>();

export function rateLimited(
  key: string,
  max: number,
  windowMs: number
): boolean {
  const now = Date.now();
  const times = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (times.length >= max) {
    buckets.set(key, times);
    return true;
  }
  times.push(now);
  buckets.set(key, times);
  // opportunistic cleanup so the map can't grow forever
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) {
      if (v.every((t) => now - t > windowMs)) buckets.delete(k);
    }
  }
  return false;
}

export function clientIp(req: Request): string {
  return (
    (req as any).headers
      ?.get("x-forwarded-for")
      ?.split(",")[0]
      ?.trim() || "anon"
  );
}
