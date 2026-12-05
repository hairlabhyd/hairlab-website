"use client";

import { useEffect, useMemo, useState } from "react";
import QRCode from "qrcode";
import { toast } from "sonner";

interface UpiOrder {
  orderId: string;
  upiId: string;
  upiPayee: string;
  amount: number;
}

interface Props {
  order: UpiOrder;
  onPaid: () => void;
}

export function UpiPaymentOverlay({ order, onPaid }: Props) {
  const [qrDataUrl, setQrDataUrl] = useState<string>("");
  const [copied, setCopied] = useState(false);

  const amountRupees = Math.round(order.amount / 100);
  const orderShortId = order.orderId.split("_").pop();

  // UPI deep-link — same string used for both the QR code AND the "Open App"
  // button. Scanning the QR with GPay/PhonePe/Paytm opens the app with amount
  // + payee + note pre-filled (Bharat QR / UPI deep-link standard).
  const upiString = useMemo(
    () =>
      `upi://pay?pa=${encodeURIComponent(order.upiId)}&pn=${encodeURIComponent(
        order.upiPayee
      )}&am=${amountRupees}&cu=INR&tn=${encodeURIComponent(
        "HAIR LAB Order " + orderShortId
      )}`,
    [order.upiId, order.upiPayee, amountRupees, orderShortId]
  );

  // Generate the QR code as a PNG data URL on the client.
  // High error correction so the brand color + logo overlay don't break scans.
  useEffect(() => {
    QRCode.toDataURL(upiString, {
      width: 480,
      margin: 1,
      errorCorrectionLevel: "H",
      color: { dark: "#1A3D2A", light: "#FFFFFF" },
    })
      .then(setQrDataUrl)
      .catch((e) => console.error("QR generation failed:", e));
  }, [upiString]);

  function copyUpiId() {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(order.upiId);
      setCopied(true);
      toast.success("UPI ID copied!");
      setTimeout(() => setCopied(false), 2000);
    }
  }

  return (
    <div className="fixed inset-0 z-[200] bg-[#1A3D2A] flex flex-col items-center justify-center p-4 sm:p-6 overflow-y-auto">
      <div className="bg-[#F4ECD8] rounded-lg max-w-md w-full p-5 sm:p-7 my-auto">
        {/* Header */}
        <div className="text-center mb-4">
          <p className="text-[10px] tracking-[0.3em] uppercase text-[#5C6B3A] mb-1">
            Order Placed · #{orderShortId}
          </p>
          <h2 className="font-[family-name:var(--font-playfair)] text-2xl sm:text-3xl text-[#1A3D2A] mb-1">
            Scan & Pay
          </h2>
          <p className="text-[11px] text-[#2C2416]/60">
            Open any UPI app · scan the code · pay
          </p>
        </div>

        {/* Amount — big, prominent */}
        <div className="text-center bg-white rounded-md py-3 mb-4 border border-[#1A3D2A]/10">
          <p className="text-[9px] tracking-[0.25em] uppercase text-[#2C2416]/50">
            Amount to pay
          </p>
          <p className="font-[family-name:var(--font-playfair)] text-4xl text-[#1A3D2A] leading-tight">
            ₹{amountRupees.toLocaleString("en-IN")}
          </p>
        </div>

        {/* QR code — the primary element. Big enough to scan from another phone
            or for the customer to scan with their own UPI app's scanner. */}
        <div className="bg-white rounded-md p-4 mb-4 border border-[#1A3D2A]/10 flex justify-center">
          {qrDataUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={qrDataUrl}
              alt="UPI QR code — scan to pay"
              className="w-full max-w-[260px] h-auto"
            />
          ) : (
            <div className="w-full max-w-[260px] aspect-square bg-[#1A3D2A]/5 animate-pulse rounded" />
          )}
        </div>

        {/* UPI ID with copy button — for customers who prefer to type/paste */}
        <button
          type="button"
          onClick={copyUpiId}
          className="w-full bg-white rounded-md p-3 mb-4 border border-[#1A3D2A]/10 text-left flex items-center justify-between gap-2 hover:bg-[#FBF6E9] transition-colors"
        >
          <div className="min-w-0 flex-1">
            <p className="text-[9px] tracking-[0.2em] uppercase text-[#2C2416]/50">
              Or copy UPI ID
            </p>
            <p className="font-mono text-sm text-[#1A3D2A] font-semibold truncate">
              {order.upiId}
            </p>
          </div>
          <span className="flex-shrink-0 px-3 py-1.5 text-[9px] tracking-[0.15em] uppercase bg-[#1A3D2A] text-[#F4ECD8] rounded-sm">
            {copied ? "✓ Copied" : "Copy"}
          </span>
        </button>

        {/* PRIMARY CTA — "Open UPI App & Pay" (deep link, opens installed UPI apps).
            This is the easiest path: one tap, app opens with everything pre-filled. */}
        <a
          href={upiString}
          className="block w-full text-center bg-[#1A3D2A] text-[#F4ECD8] py-4 rounded-sm text-xs tracking-[0.2em] uppercase mb-2 hover:bg-[#2C2416] transition-colors font-medium"
        >
          Open UPI App & Pay ₹{amountRupees.toLocaleString("en-IN")}
        </a>

        {/* SECONDARY CTA — "I've Paid". Customer taps this after paying in
            their UPI app, regardless of which path they used (scan or deep link). */}
        <button
          type="button"
          onClick={onPaid}
          className="block w-full text-center border border-[#1A3D2A]/30 text-[#1A3D2A] py-3 rounded-sm text-[11px] tracking-[0.2em] uppercase hover:bg-[#1A3D2A]/5 transition-colors"
        >
          I&apos;ve Paid — View Order
        </button>

        {/* Reassurance line */}
        <p className="text-[10px] text-[#2C2416]/50 mt-4 leading-relaxed text-center">
          We&apos;ll confirm your payment and ship same day. Help? WhatsApp{" "}
          <strong>+91 76739 03617</strong>
        </p>
      </div>
    </div>
  );
}
