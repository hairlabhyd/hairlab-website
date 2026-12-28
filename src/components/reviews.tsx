"use client";

import { useState } from "react";
import { Star } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import type { Review } from "@/lib/reviews";

// ─── Stars ──────────────────────────────────────────────────────────
// Interactive (form) and read-only (list) star rendering.
export function StarPicker({
  value,
  onChange,
}: {
  value: number;
  onChange: (v: number) => void;
}) {
  const [hover, setHover] = useState(0);
  return (
    <div className="flex items-center gap-1" role="radiogroup" aria-label="Star rating">
      {[1, 2, 3, 4, 5].map((star) => (
        <button
          key={star}
          type="button"
          role="radio"
          aria-label={`${star} star${star > 1 ? "s" : ""}`}
          aria-checked={value === star}
          onMouseEnter={() => setHover(star)}
          onMouseLeave={() => setHover(0)}
          onClick={() => onChange(star)}
          className="p-0.5 transition-transform hover:scale-110 focus:outline-none"
        >
          <Star
            className={`h-7 w-7 transition-colors ${
              (hover || value) >= star
                ? "fill-[#B8860B] text-[#B8860B]"
                : "fill-transparent text-[#2C2416]/30"
            }`}
          />
        </button>
      ))}
    </div>
  );
}

export function StarDisplay({
  rating,
  size = "sm",
}: {
  rating: number;
  size?: "sm" | "md";
}) {
  const dim = size === "md" ? "h-4 w-4" : "h-3.5 w-3.5";
  return (
    <div className="flex items-center gap-0.5" aria-label={`${rating} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((star) => (
        <Star
          key={star}
          className={`${dim} ${
            rating >= star - 0.5
              ? "fill-[#B8860B] text-[#B8860B]"
              : "fill-transparent text-[#2C2416]/25"
          }`}
        />
      ))}
    </div>
  );
}

// ─── Review card ────────────────────────────────────────────────────
function ReviewCard({ review }: { review: Review }) {
  const date = new Date(review.createdAt).toLocaleDateString("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  return (
    <div className="p-4 rounded-sm bg-[#FBF6E9] border border-[#2C2416]/10">
      <div className="flex items-center justify-between gap-3 mb-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="w-7 h-7 rounded-full bg-[#1A3D2A] text-[#F4ECD8] flex items-center justify-center text-[11px] font-medium flex-shrink-0">
            {review.name.trim().charAt(0).toUpperCase()}
          </span>
          <span className="text-sm font-medium text-[#2C2416] truncate">
            {review.name}
          </span>
          {review.verified && (
            <Badge className="bg-[#7A8450]/15 text-[#5C6B3A] hover:bg-[#7A8450]/15 rounded-full px-2 text-[9px] tracking-[0.1em] uppercase border border-[#7A8450]/25 flex-shrink-0">
              Verified buyer
            </Badge>
          )}
        </div>
        <span className="text-[10px] text-[#2C2416]/40 flex-shrink-0">{date}</span>
      </div>
      <StarDisplay rating={review.rating} />
      {review.text && (
        <p className="text-sm text-[#2C2416]/80 leading-relaxed mt-2 whitespace-pre-line">
          {review.text}
        </p>
      )}
    </div>
  );
}

// ─── Write-a-review form ────────────────────────────────────────────
function ReviewForm({
  productSlug,
  onSubmitted,
}: {
  productSlug: string;
  onSubmitted: () => void;
}) {
  const [rating, setRating] = useState(0);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [text, setText] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [done, setDone] = useState(false);

  async function submit() {
    if (rating === 0) {
      toast.error("Please tap the stars to rate first");
      return;
    }
    if (!name.trim()) {
      toast.error("Please add your name");
      return;
    }
    setSubmitting(true);
    try {
      const res = await fetch("/api/reviews", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          productSlug,
          name: name.trim(),
          rating,
          text: text.trim(),
          phone: phone.trim(),
          website: "", // honeypot — stays empty for humans
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        toast.error(data.error || "Could not save — please try again.");
        return;
      }
      setDone(true);
      onSubmitted();
    } catch {
      toast.error("Network problem — please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  if (done) {
    return (
      <div className="p-6 rounded-sm bg-[#7A8450]/10 border border-[#7A8450]/25 text-center">
        <p className="font-[family-name:var(--font-playfair)] italic text-lg text-[#2C2416]">
          Thank you 🍃
        </p>
        <p className="text-sm text-[#2C2416]/70 mt-1">
          Your review will appear after a quick check by us.
        </p>
      </div>
    );
  }

  return (
    <div className="p-5 rounded-sm bg-[#FBF6E9] border border-[#2C2416]/10 space-y-4">
      <div>
        <p className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/50 mb-2">
          Your rating
        </p>
        <StarPicker value={rating} onChange={setRating} />
      </div>
      <div className="grid sm:grid-cols-2 gap-3">
        <div>
          <p className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/50 mb-2">
            Your name
          </p>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={40}
            placeholder="e.g. Priya"
            className="bg-white border-[#2C2416]/15 rounded-sm"
          />
        </div>
        <div>
          <p className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/50 mb-2">
            Phone (optional)
          </p>
          <Input
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            maxLength={20}
            inputMode="tel"
            placeholder="For your Verified badge"
            className="bg-white border-[#2C2416]/15 rounded-sm"
          />
        </div>
      </div>
      <div>
        <p className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/50 mb-2">
          Your experience (optional)
        </p>
        <Textarea
          value={text}
          onChange={(e) => setText(e.target.value)}
          maxLength={600}
          rows={3}
          placeholder="What did you think of it?"
          className="bg-white border-[#2C2416]/15 rounded-sm resize-none"
        />
        <p className="text-[10px] text-[#2C2416]/40 mt-1 text-right">
          {text.length}/600
        </p>
      </div>
      <Button
        onClick={submit}
        disabled={submitting}
        className="w-full bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-5 text-[11px] tracking-[0.2em] uppercase font-medium"
      >
        {submitting ? "Sending…" : "Submit review"}
      </Button>
      <p className="text-[10px] text-[#2C2416]/40 text-center leading-relaxed">
        Reviews are checked by us before they appear — no spam, only real
        hair stories. Your number is never shown publicly.
      </p>
    </div>
  );
}

// ─── The full Reviews tab ───────────────────────────────────────────
// Published reviews come from the server (lib/reviews.ts via props);
// submitting queues a review for the founder's approval.
export function ReviewsSection({
  productSlug,
  publishedReviews,
}: {
  productSlug: string;
  publishedReviews: Review[];
}) {
  const [showForm, setShowForm] = useState(false);
  const [showAll, setShowAll] = useState(false);

  const count = publishedReviews.length;
  const visible = showAll ? publishedReviews : publishedReviews.slice(0, 4);
  const average =
    count > 0
      ? publishedReviews.reduce((s, r) => s + r.rating, 0) / count
      : 0;

  return (
    <div className="space-y-5">
      {/* Summary */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        {count > 0 ? (
          <div className="flex items-center gap-3">
            <StarDisplay rating={average} size="md" />
            <span className="text-sm text-[#2C2416]/70">
              {average.toFixed(1)} · {count} review{count > 1 ? "s" : ""}
            </span>
          </div>
        ) : (
          <p className="text-sm text-[#2C2416]/50 italic">
            No reviews yet — be the first to share your experience.
          </p>
        )}
        <button
          onClick={() => setShowForm((v) => !v)}
          className="text-[11px] tracking-[0.15em] uppercase text-[#5C6B3A] hover:text-[#1A3D2A] transition-colors"
        >
          {showForm ? "Close" : "Write a review"}
        </button>
      </div>

      {/* Form */}
      {showForm && (
        <ReviewForm productSlug={productSlug} onSubmitted={() => setShowForm(false)} />
      )}

      {/* Published reviews */}
      <div className="space-y-3">
        {visible.map((r) => (
          <ReviewCard key={r.id} review={r} />
        ))}
        {count > 4 && !showAll && (
          <button
            onClick={() => setShowAll(true)}
            className="w-full text-center text-[11px] tracking-[0.15em] uppercase text-[#2C2416]/60 hover:text-[#2C2416] py-2 transition-colors"
          >
            Show all {count} reviews
          </button>
        )}
      </div>
    </div>
  );
}
