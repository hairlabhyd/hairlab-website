"use client";

import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";
import { Check, Copy, Loader2, ShieldCheck } from "lucide-react";

// ─────────────────────────────────────────────────────────────────
// UPI PAYMENT PANEL — used in two places:
//   1. Checkout (right after the order is created)
//   2. The order tracking page (CREATED orders — "complete payment")
//
// Mobile : UPI app intent buttons (PhonePe / GPay / Paytm / any)
// Desktop: dynamic QR with the exact amount embedded
// Both   : copy UPI ID + UTR reference submission
//
// "I've Paid" NEVER completes the order — it submits the customer's
// UPI reference (UTR) so the founder can verify it. The order stays
// PENDING_CONFIRMATION until the founder confirms in /admin.
// ─────────────────────────────────────────────────────────────────

interface Props {
  orderId: string;
  upiId: string;
  upiPayee: string;
  amount: number; // paise
  onSubmitted: (orderId: string) => void;
  compact?: boolean; // tracking page uses a slightly tighter layout
}

export function UpiPaymentPanel({
  orderId,
  upiId,
  upiPayee,
  amount,
  onSubmitted,
  compact = false,
}: Props) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState<"id" | "amount" | null>(null);
  const [utr, setUtr] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const amountRupees = Math.round(amount / 100);

  // One UPI deep link to rule them all: the QR encodes exactly this
  // string, and the intent buttons use it (or an app-specific scheme).
  const upiString = useMemo(
    () =>
      `upi://pay?pa=${encodeURIComponent(upiId)}&pn=${encodeURIComponent(
        upiPayee
      )}&am=${amountRupees}&cu=INR&tn=${encodeURIComponent(
        `HAIR LAB ${orderId}`
      )}`,
    [upiId, upiPayee, amountRupees, orderId]
  );

  useEffect(() => {
    QRCode.toDataURL(upiString, {
      width: 440,
      margin: 1,
      errorCorrectionLevel: "H",
      color: { dark: "#1A3D2A", light: "#FFFFFF" },
    })
      .then(setQrDataUrl)
      .catch((e) => console.error("QR generation failed:", e));
  }, [upiString]);

  function copy(text: string, what: "id" | "amount") {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      setCopied(what);
      toast.success(what === "id" ? "UPI ID copied!" : "Amount copied!");
      setTimeout(() => setCopied(null), 2000);
    }
  }

  async function submitUtr() {
    const clean = utr.trim().toUpperCase();
    if (!/^[A-Z0-9]{6,30}$/.test(clean)) {
      setError(
        "Enter the UPI reference number (UTR) from your payment app — 6 to 30 letters/digits, no spaces."
      );
      return;
    }
    setError("");
    setSubmitting(true);
    try {
      const res = await fetch("/api/checkout/verify", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          orderId,
          razorpayOrderId: null,
          razorpayPaymentId: null,
          razorpaySignature: null,
          paymentMethod: "upi",
          utr: clean,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Could not submit — please try again.");
      }
      toast.success(
        "Reference received — we're verifying your payment now."
      );
      onSubmitted(orderId);
    } catch (e: any) {
      setError(e.message || "Could not submit — please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  const apps: { label: string; href: string; primary?: boolean }[] = [
    {
      label: "PhonePe",
      href: upiString.replace("upi://", "phonepe://"),
      primary: true,
    },
    { label: "GPay", href: upiString.replace("upi://", "tez://") },
    { label: "Paytm", href: upiString.replace("upi://", "paytmmp://") },
    { label: "Other UPI app", href: upiString },
  ];

  return (
    <div className={compact ? "" : "bg-[#F4ECD8] rounded-lg max-w-md w-full p-5 sm:p-7"}>
      {/* Amount */}
      <div className="text-center bg-white rounded-md py-3 mb-4 border border-[#1A3D2A]/10">
        <p className="text-[9px] tracking-[0.25em] uppercase text-[#2C2416]/50">
          Amount to pay · order {orderId}
        </p>
        <button
          type="button"
          onClick={() => copy(`₹${amountRupees}`, "amount")}
          className="font-[family-name:var(--font-playfair)] text-4xl text-[#1A3D2A] leading-tight"
        >
          ₹{amountRupees.toLocaleString("en-IN")}
        </button>
      </div>

      {/* QR — primary on desktop */}
      <div className="bg-white rounded-md p-4 mb-4 border border-[#1A3D2A]/10 flex flex-col items-center">
        {qrDataUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            src={qrDataUrl}
            alt={`UPI QR code — scan with any UPI app to pay ₹${amountRupees}`}
            className="w-full max-w-[240px] h-auto"
          />
        ) : (
          <div className="w-full max-w-[240px] aspect-square bg-[#1A3D2A]/5 animate-pulse rounded" />
        )}
        <p className="text-[10px] text-[#2C2416]/50 mt-2 text-center">
          Scan with any UPI app · amount is pre-filled
        </p>
      </div>

      {/* App intents — primary on mobile */}
      <div className="grid grid-cols-2 gap-2 mb-3">
        {apps.map((app) => (
          <a
            key={app.label}
            href={app.href}
            className={`text-center rounded-sm text-[11px] tracking-[0.15em] uppercase font-medium py-3 transition-colors ${
              app.primary
                ? "bg-[#1A3D2A] text-[#F4ECD8] hover:bg-[#0F2A1C]"
                : "border border-[#1A3D2A]/30 text-[#1A3D2A] hover:bg-[#1A3D2A]/5"
            }`}
          >
            {app.label}
          </a>
        ))}
      </div>

      {/* UPI ID copy */}
      <button
        type="button"
        onClick={() => copy(upiId, "id")}
        className="w-full bg-white rounded-md p-3 mb-4 border border-[#1A3D2A]/10 text-left flex items-center justify-between gap-2 hover:bg-[#FBF6E9] transition-colors"
      >
        <div className="min-w-0 flex-1">
          <p className="text-[9px] tracking-[0.2em] uppercase text-[#2C2416]/50">
            Paying to
          </p>
          <p className="font-mono text-sm text-[#1A3D2A] font-semibold truncate">
            {upiId} · HAIR LAB.
          </p>
        </div>
        <span className="flex-shrink-0 px-3 py-1.5 text-[9px] tracking-[0.15em] uppercase bg-[#1A3D2A] text-[#F4ECD8] rounded-sm inline-flex items-center gap-1">
          {copied === "id" ? (
            <>
              <Check className="h-3 w-3" /> Copied
            </>
          ) : (
            <>
              <Copy className="h-3 w-3" /> Copy
            </>
          )}
        </span>
      </button>

      {/* UTR submission — the only "I've Paid" path, and it only
          submits the reference for verification. */}
      <div className="bg-[#FBF6E9] rounded-md p-4 border border-[#B8860B]/30">
        <p className="text-[10px] tracking-[0.25em] uppercase text-[#8C6708] mb-1">
          After paying — submit your reference
        </p>
        <p className="text-[11px] text-[#2C2416]/70 leading-relaxed mb-3">
          Open your UPI app&apos;s transaction history and copy the{" "}
          <strong>UPI reference / UTR number</strong>. We verify it against
          our account, then your order is confirmed — usually within a few
          hours.
        </p>
        <div className="flex gap-2">
          <input
            value={utr}
            onChange={(e) => setUtr(e.target.value.toUpperCase())}
            onKeyDown={(e) => e.key === "Enter" && submitUtr()}
            inputMode="text"
            autoCapitalize="characters"
            placeholder="e.g. 4213 8765 0912"
            className="flex-1 bg-white border border-[#2C2416]/15 px-3 py-3 rounded-sm text-sm font-mono tracking-wider focus:outline-none focus:ring-2 focus:ring-[#1A3D2A]/40"
            aria-label="UPI reference number (UTR)"
          />
          <button
            type="button"
            onClick={submitUtr}
            disabled={submitting || utr.trim().length < 6}
            className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-sm px-4 text-[10px] tracking-[0.15em] uppercase font-medium disabled:opacity-50 disabled:cursor-not-allowed inline-flex items-center gap-1.5 whitespace-nowrap"
          >
            {submitting ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" /> Checking
              </>
            ) : (
              <>
                <Check className="h-3.5 w-3.5" /> I&apos;ve Paid
              </>
            )}
          </button>
        </div>
        {error && (
          <p className="text-[11px] text-[#B8553C] mt-2 leading-snug">{error}</p>
        )}
        <p className="text-[10px] text-[#2C2416]/50 mt-2.5 leading-relaxed flex items-start gap-1.5">
          <ShieldCheck className="h-3.5 w-3.5 flex-shrink-0 mt-0.5 text-[#5C6B3A]" />
          Your order is confirmed only after we verify the payment — you&apos;ll
          get a WhatsApp + email the moment it is.
        </p>
      </div>
    </div>
  );
}
