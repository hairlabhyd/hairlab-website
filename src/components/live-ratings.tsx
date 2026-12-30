"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Star } from "lucide-react";
import { toast } from "sonner";

// ─────────────────────────────────────────────────────────────────
// LIVE STAR RATINGS — the customer-facing side of the automatic
// rating system.
//
//   <LiveRatingsProvider slugs={[...]}>   one fetch per page
//   <RatingStars slug="mane" />           avg + count (cards, headers)
//   <RateThisProduct slug="mane" />       tap a star → saved instantly
//   <RatingsJsonLd slug="mane" />         aggregateRating for Google
//
// No submit button, no text, no approval — tapping a star saves the
// rating immediately (the customer's own rating can be updated by
// tapping again). Averages update everywhere automatically.
// ─────────────────────────────────────────────────────────────────

export interface RatingSummary {
  average: number;
  count: number;
  distribution: { 1: number; 2: number; 3: number; 4: number; 5: number };
}

interface RatingsContextValue {
  ratings: Record<string, RatingSummary>;
  mine: Record<string, number>;
  ready: boolean;
  rate: (slug: string, value: number) => Promise<void>;
  refresh: () => void;
}

const RatingsContext = createContext<RatingsContextValue>({
  ratings: {},
  mine: {},
  ready: false,
  rate: async () => {},
  refresh: () => {},
});

export function LiveRatingsProvider({
  slugs,
  children,
}: {
  slugs: string[];
  children: React.ReactNode;
}) {
  const [ratings, setRatings] = useState<Record<string, RatingSummary>>({});
  const [mine, setMine] = useState<Record<string, number>>({});
  const [ready, setReady] = useState(false);
  const inflight = useRef(false);

  const deviceId = useMemo(() => {
    if (typeof window === "undefined") return "";
    try {
      let id = localStorage.getItem("hairlab_device_id");
      if (!id) {
        id =
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `dev-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
        localStorage.setItem("hairlab_device_id", id);
      }
      return id;
    } catch {
      return "";
    }
  }, []);

  const load = useCallback(async () => {
    if (inflight.current || slugs.length === 0) return;
    inflight.current = true;
    try {
      const params = new URLSearchParams({ slugs: slugs.join(",") });
      if (deviceId) params.set("deviceId", deviceId);
      const res = await fetch(`/api/ratings?${params.toString()}`, {
        cache: "no-store",
      });
      if (res.ok) {
        const data = await res.json();
        setRatings((prev) => ({ ...prev, ...data.ratings }));
        setMine((prev) => ({ ...prev, ...data.mine }));
      }
    } catch {
      /* ratings are decorative — never break the page */
    } finally {
      inflight.current = false;
      setReady(true);
    }
  }, [slugs, deviceId]);

  useEffect(() => {
    void load();
  }, [load]);

  const rate = useCallback(
    async (slug: string, value: number) => {
      if (!deviceId) {
        toast.error("Rating needs storage to be enabled in your browser.");
        return;
      }
      // Optimistic: the star lights up instantly.
      const prevMine = mine[slug];
      setMine((m) => ({ ...m, [slug]: value }));
      try {
        const res = await fetch("/api/ratings", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ slug, rating: value, deviceId }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || "Could not save");
        setRatings((r) => ({ ...r, [slug]: data.ratings[slug] }));
        setMine((m) => ({ ...m, [slug]: data.mine[slug] }));
        toast.success(
          prevMine
            ? `Updated to ${value} star${value > 1 ? "s" : ""} — thank you!`
            : `Saved — ${value} star${value > 1 ? "s" : ""}. Thank you! 🍃`
        );
      } catch (e: any) {
        setMine((m) => {
          const next = { ...m };
          if (prevMine) next[slug] = prevMine;
          else delete next[slug];
          return next;
        });
        toast.error(e?.message || "Could not save your rating — please try again.");
      }
    },
    [deviceId, mine]
  );

  const value = useMemo(
    () => ({ ratings, mine, ready, rate, refresh: load }),
    [ratings, mine, ready, rate, load]
  );

  return <RatingsContext.Provider value={value}>{children}</RatingsContext.Provider>;
}

// ── Read-only display: average + count ────────────────────────────

export function RatingStars({
  slug,
  size = "sm",
}: {
  slug: string;
  size?: "sm" | "md" | "lg";
}) {
  const { ratings } = useContext(RatingsContext);
  const s = ratings[slug];
  const dim = size === "lg" ? "h-5 w-5" : size === "md" ? "h-4 w-4" : "h-3.5 w-3.5";
  const label = size === "sm" ? "text-[11px]" : "text-sm";
  if (!s || s.count === 0) return null;
  return (
    <div className="flex items-center gap-1.5">
      <div className="flex items-center gap-0.5" aria-label={`Rated ${s.average.toFixed(1)} out of 5`}>
        {[1, 2, 3, 4, 5].map((star) => (
          <Star
            key={star}
            className={`${dim} ${
              s.average >= star - 0.5
                ? "fill-[#B8860B] text-[#B8860B]"
                : "fill-transparent text-[#2C2416]/25"
            }`}
          />
        ))}
      </div>
      <span className={`${label} text-[#2C2416]/60`}>
        {s.average.toFixed(1)} ({s.count})
      </span>
    </div>
  );
}

// ── Product card: interactive stars + average + count ───────────
// The founder's requirement: customers SEE and TAP the 1–5 stars
// directly on the product card in the shop grid — before ever
// opening a product page. Tap a star → saved instantly (same
// automatic system; no submit, no text, no approval). Shows the
// live average + count beside the stars; when nobody has rated
// yet it invites the first tap. Add / View buttons are untouched.
export function CardRatingStars({ slug }: { slug: string }) {
  const { ratings, mine, rate, ready } = useContext(RatingsContext);
  const [hover, setHover] = useState(0);
  const s = ratings[slug];
  const count = s?.count || 0;
  const avg = s?.average || 0;
  const myRating = mine[slug] || 0;
  // What fills the stars: hover preview → the customer's own rating
  // → the community average → nothing yet.
  const shown = hover || myRating || 0;

  const label = (() => {
    if (myRating && count > 0)
      return (
        <>
          <span className="font-medium text-[#2C2416]">{avg.toFixed(1)}</span>
          <span className="text-[#2C2416]/50"> ({count}) · yours</span>
        </>
      );
    if (myRating) return <span className="text-[#5C6B3A]">your rating</span>;
    if (count > 0)
      return (
        <>
          <span className="font-medium text-[#2C2416]">{avg.toFixed(1)}</span>
          <span className="text-[#2C2416]/50"> ({count})</span>
        </>
      );
    return <span className="text-[#2C2416]/45">Tap a star to rate</span>;
  })();

  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div
        className="flex items-center"
        role="radiogroup"
        aria-label={`Rate ${slug}: ${count > 0 ? `currently ${avg.toFixed(1)} from ${count} ratings` : "no ratings yet"}`}
      >
        {[1, 2, 3, 4, 5].map((star) => {
          const filled =
            shown > 0 ? shown >= star : count > 0 && avg >= star - 0.5;
          return (
            <button
              key={star}
              type="button"
              role="radio"
              aria-label={`${star} star${star > 1 ? "s" : ""}`}
              aria-checked={myRating === star}
              disabled={!ready}
              onMouseEnter={() => setHover(star)}
              onMouseLeave={() => setHover(0)}
              onClick={() => void rate(slug, star)}
              className="p-1 -m-0.5 transition-transform hover:scale-125 active:scale-90 focus:outline-none focus-visible:ring-1 focus-visible:ring-[#B8860B] rounded-full disabled:opacity-40"
            >
              <Star
                className={`h-4 w-4 transition-colors ${
                  filled
                    ? "fill-[#B8860B] text-[#B8860B]"
                    : "fill-transparent text-[#2C2416]/30 hover:text-[#B8860B]/70"
                }`}
              />
            </button>
          );
        })}
      </div>
      <span className="text-[11px] leading-none" aria-live="polite">
        {label}
      </span>
    </div>
  );
}

// ── Interactive: tap a star → saved instantly ─────────────────────

export function RateThisProduct({ slug }: { slug: string }) {
  const { ratings, mine, rate, ready } = useContext(RatingsContext);
  const [hover, setHover] = useState(0);
  const s = ratings[slug];
  const myRating = mine[slug] || 0;
  const shown = hover || myRating;

  return (
    <div className="p-5 rounded-sm bg-[#FBF6E9] border border-[#2C2416]/10">
      <p className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/50 mb-3">
        {myRating ? "Your rating — tap to change" : "Rate this ritual"}
      </p>
      <div className="flex items-center gap-4 flex-wrap">
        <div className="flex items-center gap-1" role="radiogroup" aria-label="Your star rating">
          {[1, 2, 3, 4, 5].map((star) => (
            <button
              key={star}
              type="button"
              role="radio"
              aria-label={`${star} star${star > 1 ? "s" : ""}`}
              aria-checked={myRating === star}
              disabled={!ready}
              onMouseEnter={() => setHover(star)}
              onMouseLeave={() => setHover(0)}
              onClick={() => void rate(slug, star)}
              className="p-1 transition-transform hover:scale-110 active:scale-95 focus:outline-none disabled:opacity-40"
            >
              <Star
                className={`h-9 w-9 transition-colors ${
                  shown >= star
                    ? "fill-[#B8860B] text-[#B8860B]"
                    : "fill-transparent text-[#2C2416]/30"
                }`}
              />
            </button>
          ))}
        </div>
        {s && s.count > 0 && (
          <div className="text-sm text-[#2C2416]/70">
            <span className="font-medium text-[#2C2416]">{s.average.toFixed(1)}</span>{" "}
            from {s.count} rating{s.count > 1 ? "s" : ""}
          </div>
        )}
      </div>
      <p className="text-[10px] text-[#2C2416]/40 mt-3 leading-relaxed">
        Tap a star — it saves instantly. No forms, nothing to fill. Your own
        rating can be updated any time by tapping again.
      </p>
    </div>
  );
}

// ── Product page: ratings summary block ───────────────────────────

export function RatingsSection({ slug }: { slug: string }) {
  const { ratings, mine } = useContext(RatingsContext);
  const s = ratings[slug];

  if (!s || s.count === 0) {
    return (
      <div className="space-y-4">
        <RateThisProduct slug={slug} />
        <p className="text-sm text-[#2C2416]/50 italic text-center">
          No ratings yet — yours takes a single tap.
        </p>
      </div>
    );
  }

  const total = s.count;
  const pct = (n: number) => Math.round((n / total) * 100);
  const myRating = mine[slug];

  return (
    <div className="space-y-5">
      {/* Big average */}
      <div className="flex items-center gap-5 flex-wrap justify-center sm:justify-start">
        <div className="text-center sm:text-left">
          <p className="font-[family-name:var(--font-playfair)] text-5xl text-[#2C2416] leading-none">
            {s.average.toFixed(1)}
          </p>
          <div className="flex items-center gap-0.5 mt-2 justify-center sm:justify-start">
            {[1, 2, 3, 4, 5].map((star) => (
              <Star
                key={star}
                className={`h-4 w-4 ${
                  s.average! >= star - 0.5
                    ? "fill-[#B8860B] text-[#B8860B]"
                    : "fill-transparent text-[#2C2416]/25"
                }`}
              />
            ))}
          </div>
          <p className="text-xs text-[#2C2416]/60 mt-1">
            {total} rating{total > 1 ? "s" : ""}
          </p>
        </div>

        {/* Distribution */}
        <div className="flex-1 min-w-[200px] max-w-xs space-y-1.5">
          {([5, 4, 3, 2, 1] as const).map((star) => (
            <div key={star} className="flex items-center gap-2">
              <span className="text-[11px] text-[#2C2416]/60 w-3 text-right">{star}</span>
              <Star className="h-3 w-3 fill-[#B8860B] text-[#B8860B]" />
              <div className="flex-1 h-1.5 rounded-full bg-[#2C2416]/10 overflow-hidden">
                <div
                  className="h-full rounded-full bg-[#B8860B]"
                  style={{ width: `${pct(s.distribution[star])}%` }}
                />
              </div>
              <span className="text-[11px] text-[#2C2416]/50 w-8">
                {s.distribution[star]}
              </span>
            </div>
          ))}
        </div>
      </div>

      <RateThisProduct slug={slug} />

      {myRating && (
        <p className="text-xs text-[#5C6B3A] text-center">
          You rated this {myRating} star{myRating > 1 ? "s" : ""} — tap above to change it.
        </p>
      )}
    </div>
  );
}

// ── Google rich result: aggregateRating (only with real ratings) ──

export function RatingsJsonLd({ slug, name }: { slug: string; name: string }) {
  const { ratings, ready } = useContext(RatingsContext);
  const s = ratings[slug];
  if (!ready || !s || s.count === 0) return null;
  const el = {
    "@context": "https://schema.org",
    "@type": "Product",
    name,
    aggregateRating: {
      "@type": "AggregateRating",
      ratingValue: s.average.toFixed(1),
      reviewCount: s.count,
      bestRating: "5",
      worstRating: "1",
    },
  };
  return (
    <script
      type="application/ld+json"
      dangerouslySetInnerHTML={{ __html: JSON.stringify(el) }}
    />
  );
}
