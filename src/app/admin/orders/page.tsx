"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Check, X, RefreshCw, Lock, Package, Phone, Truck } from "lucide-react";
import { toast } from "sonner";

// Founder-only order verification page. Manual-UPI orders land here in
// PENDING_CONFIRMATION after the customer taps "I've Paid". Founder checks
// their UPI app for the matching credit (amount + name), then Confirms or
// Rejects. Confirmed = blend + ship. Rejected = customer didn't actually pay.

interface AdminOrder {
  id: string;
  customerName: string;
  customerPhone: string;
  amount: number;
  paymentMethod: string;
  status: string;
  createdAt: string;
  items: { name: string; quantity: number; price: number }[];
}

// Shape returned by /api/admin/settings — booleans only, plus the public
// UPI VPA so the founder can verify payments go to the right account.
interface SystemSettings {
  upi: { configured: boolean; vpa: string; source: "env" | "admin" | "default" };
  telegram: { configured: boolean };
  whatsapp: { configured: boolean; hasToken: boolean; hasPhoneNumberId: boolean };
  razorpay: { configured: boolean; webhookSecret: boolean };
  email: { configured: boolean };
}

// Result card from /api/admin/whatsapp-setup auto-setup.
interface WhatsappSetupResult {
  ok: boolean;
  phoneNumberId?: string;
  displayNumber?: string;
  templatesCreated?: number;
  templatesSkipped?: number;
  failures?: string[];
  steps?: string[];
  error?: string;
}

// One green-lights row in the system status panel.
function StatusRow({
  ok,
  label,
  hint,
  fix,
}: {
  ok: boolean;
  label: string;
  hint?: string;
  fix?: string;
}) {
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[#2C2416] flex items-center gap-1.5">
          <span className={ok ? "text-[#5C6B3A]" : "text-[#B8553C]"}>●</span>
          {label}
        </p>
        {hint && <p className="text-[10px] text-[#2C2416]/50 ml-3.5">{hint}</p>}
        {!ok && fix && (
          <p className="text-[10px] text-[#B8553C]/80 ml-3.5 leading-snug">{fix}</p>
        )}
      </div>
      <span
        className={`text-[9px] tracking-[0.15em] uppercase px-2 py-1 rounded-full flex-shrink-0 ${
          ok
            ? "bg-[#7A8450]/10 text-[#5C6B3A]"
            : "bg-[#B8553C]/10 text-[#B8553C]"
        }`}
      >
        {ok ? "Live" : "Off"}
      </span>
    </div>
  );
}

// One pending customer review in the moderation queue.
interface PendingReview {
  id: string;
  productSlug: string;
  name: string;
  rating: number;
  text: string | null;
  verified: boolean;
  createdAt: string;
}

export default function AdminOrdersPage() {
  const [passcode, setPasscode] = useState("");
  const [authed, setAuthed] = useState(false);
  const [authError, setAuthError] = useState("");
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [upiInput, setUpiInput] = useState("");
  const [savingUpi, setSavingUpi] = useState(false);
  const [waTokenInput, setWaTokenInput] = useState("");
  const [runningSetup, setRunningSetup] = useState(false);
  const [setupResult, setSetupResult] = useState<WhatsappSetupResult | null>(null);
  const [pendingReviews, setPendingReviews] = useState<PendingReview[]>([]);
  const [reviewActing, setReviewActing] = useState<string | null>(null);

  // Load the review moderation queue alongside the orders.
  const loadReviews = useCallback(async (pc: string) => {
    try {
      const res = await fetch("/api/admin/reviews", {
        headers: { "x-admin-passcode": pc },
      });
      if (res.ok) {
        const data = await res.json();
        setPendingReviews(data.pending || []);
      }
    } catch {
      /* review queue is best-effort */
    }
  }, []);

  // Re-fetch just the status panel (after saving settings or auto-setup).
  const refreshSettings = useCallback(async (pc: string) => {
    try {
      const res = await fetch("/api/admin/settings", {
        headers: { "x-admin-passcode": pc },
      });
      setSettings(res.ok ? await res.json() : null);
    } catch {
      /* status panel is best-effort */
    }
  }, []);

  const load = useCallback(
    async (pc: string, all: boolean) => {
      setLoading(true);
      try {
        const url = all ? "/api/admin/orders" : "/api/admin/orders?status=PENDING_CONFIRMATION";
        const res = await fetch(url, {
          headers: { "x-admin-passcode": pc },
        });
        if (res.status === 401) {
          setAuthed(false);
          setAuthError("Wrong passcode");
          return;
        }
        const data = await res.json();
        setOrders(data.orders || []);
        setAuthed(true);
        setAuthError("");
        // System status panel — which integrations are live right now.
        refreshSettings(pc);
        // Pending review queue — approve or delete from below.
        loadReviews(pc);
      } catch {
        setAuthError("Could not load orders");
      } finally {
        setLoading(false);
      }
    },
    []
  );

  // Auto-refresh the pending queue every 30s so new orders appear on their own.
  useEffect(() => {
    if (!authed) return;
    const timer = setInterval(() => load(passcode, showAll), 30000);
    return () => clearInterval(timer);
  }, [authed, passcode, showAll, load]);

  async function act(orderId: string, action: "confirm" | "reject") {
    setActing(orderId);
    try {
      await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-passcode": passcode },
        body: JSON.stringify({ orderId, action }),
      });
      await load(passcode, showAll);
    } finally {
      setActing(null);
    }
  }

  // Save the UPI ID typed in the settings card (no Vercel needed).
  async function saveUpiId() {
    if (!upiInput.trim()) return;
    setSavingUpi(true);
    try {
      const res = await fetch("/api/admin/settings", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-passcode": passcode },
        body: JSON.stringify({ upiId: upiInput.trim() }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setUpiInput("");
        await refreshSettings(passcode);
      } else {
        alert(data.error || "Could not save");
      }
    } finally {
      setSavingUpi(false);
    }
  }

  // One-click WhatsApp activation: save the pasted token (if any), then
  // discover the phone-number id and create the 5 templates via Meta's API.
  async function runWhatsappSetup() {
    setRunningSetup(true);
    setSetupResult(null);
    try {
      const res = await fetch("/api/admin/whatsapp-setup", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-passcode": passcode },
        body: JSON.stringify(
          waTokenInput.trim() ? { whatsappToken: waTokenInput.trim() } : {}
        ),
      });
      const data = await res.json().catch(() => ({}));
      setSetupResult(data);
      if (res.ok && data.ok) {
        setWaTokenInput("");
        await refreshSettings(passcode);
      }
    } catch {
      setSetupResult({ ok: false, error: "Network error — try again." });
    } finally {
      setRunningSetup(false);
    }
  }

  // Publish or delete a pending review. Publishing needs the GitHub
  // token (same one as the product editor, saved in this browser).
  async function actReview(reviewId: string, action: "publish" | "delete") {
    let githubToken = "";
    try {
      githubToken = localStorage.getItem("hairlab_github_token") || "";
    } catch {
      /* private mode — no token */
    }
    if (action === "publish" && !githubToken) {
      alert(
        'To publish reviews, open the product admin (the 🌿 admin button on the shop page) once and paste your GitHub token under "Token" — it stays saved in this browser.'
      );
      return;
    }
    setReviewActing(reviewId);
    try {
      const res = await fetch("/api/admin/reviews", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-passcode": passcode,
        },
        body: JSON.stringify({ action, reviewId, githubToken }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        alert(data.error || "Action failed — try again.");
        return;
      }
      if (data.message) toast.success(data.message);
      await loadReviews(passcode);
    } catch {
      alert("Network error — try again.");
    } finally {
      setReviewActing(null);
    }
  }

  // ── Login gate ──
  if (!authed) {
    return (
      <div className="min-h-screen bg-[#F4ECD8] flex items-center justify-center px-5">
        <div className="max-w-sm w-full text-center">
          <div className="inline-flex items-center justify-center w-14 h-14 rounded-full bg-[#1A3D2A] text-[#F4ECD8] mb-5">
            <Lock className="h-6 w-6" strokeWidth={1.8} />
          </div>
          <h1 className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416] mb-2">
            Order verification
          </h1>
          <p className="text-xs text-[#2C2416]/60 mb-6">
            Founder access — confirm payments before orders ship.
          </p>
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && load(passcode, showAll)}
            placeholder="Admin passcode"
            className="w-full bg-white border border-[#2C2416]/15 px-4 py-3 rounded-sm text-sm text-center focus:outline-none focus:ring-2 focus:ring-[#1A3D2A]/40 mb-3"
            autoFocus
          />
          {authError && (
            <p className="text-[11px] text-[#B8553C] mb-3">{authError}</p>
          )}
          <Button
            onClick={() => load(passcode, showAll)}
            disabled={loading || !passcode}
            className="w-full bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-5 text-[11px] tracking-[0.2em] uppercase"
          >
            {loading ? "Checking..." : "Enter"}
          </Button>
        </div>
      </div>
    );
  }

  const pendingCount = orders.filter((o) => o.status === "PENDING_CONFIRMATION").length;

  // ── Orders list ──
  return (
    <div className="min-h-screen bg-[#F4ECD8] px-4 sm:px-6 py-10">
      <div className="max-w-2xl mx-auto">
        <div className="flex items-center justify-between mb-6">
          <div>
            <h1 className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416]">
              {showAll ? "All orders" : "Awaiting payment verification"}
            </h1>
            <p className="text-[11px] text-[#2C2416]/60 mt-1">
              {showAll
                ? `${orders.length} orders (latest 50)`
                : pendingCount === 0
                ? "Queue clear — nothing to verify 🎉"
                : `${pendingCount} order${pendingCount === 1 ? "" : "s"} to verify`}
            </p>
          </div>
          <div className="flex gap-2">
            <Button
              onClick={() => setShowAll(!showAll)}
              variant="outline"
              className="bg-white border-[#2C2416]/15 text-[#2C2416] rounded-full px-4 text-[10px] tracking-[0.15em] uppercase"
            >
              {showAll ? "Pending only" : "Show all"}
            </Button>
            <Button
              onClick={() => load(passcode, showAll)}
              variant="outline"
              className="bg-white border-[#2C2416]/15 text-[#2C2416] rounded-full px-3 text-[10px] tracking-[0.15em] uppercase"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
            </Button>
          </div>
        </div>

        {/* System status — which integrations are live, editable in place.
            The founder only ever pastes a token / UPI id here; everything
            else (phone-number-id discovery, template creation) is done by
            the auto-setup API. */}
        {settings && (
          <div className="bg-white rounded-sm p-4 sm:p-5 mb-5 border border-[#2C2416]/10">
            <p className="text-[10px] tracking-[0.25em] uppercase text-[#2C2416]/50 mb-3">
              System status
            </p>
            <div className="grid gap-2.5 text-[11px]">
              <StatusRow
                ok={settings.upi.configured}
                label="Direct UPI — customer payments go to:"
                hint={settings.upi.vpa}
                fix="Check this is YOUR UPI ID. Wrong? Type the right one below and press Save."
              />
              <div className="flex gap-2 ml-3.5">
                <input
                  value={upiInput}
                  onChange={(e) => setUpiInput(e.target.value)}
                  placeholder="yourname@bank — set if the above is wrong"
                  className="flex-1 bg-[#FBF6E9] border border-[#2C2416]/15 px-3 py-2 rounded-sm text-[11px] focus:outline-none focus:ring-2 focus:ring-[#1A3D2A]/40"
                />
                <Button
                  onClick={saveUpiId}
                  disabled={savingUpi || !upiInput.trim()}
                  className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-sm px-4 text-[10px] tracking-[0.15em] uppercase"
                >
                  {savingUpi ? "Saving…" : "Save"}
                </Button>
              </div>

              <StatusRow
                ok={settings.whatsapp.configured}
                label="WhatsApp — customers get updates from your number"
                fix={
                  settings.whatsapp.hasToken
                    ? "Token saved. Press “Run auto-setup” to finish (finds your number + creates the 5 templates)."
                    : "Paste your Meta token below (cheat sheet Part 1), then press “Run auto-setup”."
                }
              />
              <div className="flex gap-2 ml-3.5">
                <input
                  type="password"
                  value={waTokenInput}
                  onChange={(e) => setWaTokenInput(e.target.value)}
                  placeholder={settings.whatsapp.hasToken ? "Token saved — paste a new one to replace" : "Paste your EAA… token here"}
                  className="flex-1 bg-[#FBF6E9] border border-[#2C2416]/15 px-3 py-2 rounded-sm text-[11px] focus:outline-none focus:ring-2 focus:ring-[#1A3D2A]/40"
                />
                <Button
                  onClick={runWhatsappSetup}
                  disabled={runningSetup || (!waTokenInput.trim() && !settings.whatsapp.hasToken)}
                  className="bg-[#5C6B3A] hover:bg-[#47542C] text-[#F4ECD8] rounded-sm px-4 text-[10px] tracking-[0.15em] uppercase whitespace-nowrap"
                >
                  {runningSetup ? "Running…" : "Run auto-setup"}
                </Button>
              </div>

              <StatusRow
                ok={settings.telegram.configured}
                label="Telegram alerts — every 'I've Paid' claim pings you"
                fix="Message @BotFather on Telegram → /newbot → copy the token → send any message to your bot → open api.telegram.org/bot<TOKEN>/getUpdates → copy the chat id → add both as TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID in Vercel (the only two values that still need Vercel)."
              />
              <StatusRow
                ok={settings.razorpay.configured}
                label="Razorpay — optional cards & wallets path"
                fix="Vercel → Environment Variables → add RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET (already configured — light shows green when keys are present)."
              />
              <StatusRow
                ok={settings.email.configured}
                label="Email order confirmations"
                fix="Vercel → Environment Variables → add EMAIL_USER + EMAIL_PASS (already configured — light shows green when set)."
              />
            </div>

            {/* Auto-setup result — step log straight from the API. */}
            {setupResult && (
              <div className="mt-3 ml-3.5 bg-[#FBF6E9] border border-[#2C2416]/10 rounded-sm p-3 text-[10px] leading-relaxed">
                {setupResult.ok ? (
                  <p className="text-[#5C6B3A] font-medium">
                    ✅ WhatsApp is live{setupResult.displayNumber ? ` on ${setupResult.displayNumber}` : ""} — {setupResult.templatesCreated || 0} templates created{setupResult.templatesSkipped ? `, ${setupResult.templatesSkipped} already existed` : ""}.
                  </p>
                ) : (
                  <p className="text-[#B8553C] font-medium">⚠ {setupResult.error || "Auto-setup failed — see details below."}</p>
                )}
                {setupResult.steps && setupResult.steps.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 text-[#2C2416]/60">
                    {setupResult.steps.map((s, i) => (
                      <li key={i}>· {s}</li>
                    ))}
                  </ul>
                )}
                {setupResult.failures && setupResult.failures.length > 0 && (
                  <ul className="mt-1.5 space-y-0.5 text-[#B8553C]/80">
                    {setupResult.failures.map((f, i) => (
                      <li key={i}>· {f}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        )}

        {/* Pending customer reviews — approve (goes live after Vercel
            redeploys, ~1 min) or delete. Only real customers get through:
          verified = the phone they gave matched a real order. */}
        {pendingReviews.length > 0 && (
          <div className="bg-white rounded-sm p-4 sm:p-5 mb-5 border border-[#B8860B]/30">
            <p className="text-[10px] tracking-[0.25em] uppercase text-[#8C6708] mb-3">
              Reviews waiting for approval · {pendingReviews.length}
            </p>
            <div className="space-y-3">
              {pendingReviews.map((r) => (
                <div
                  key={r.id}
                  className="bg-[#FBF6E9] rounded-sm p-3.5 border border-[#2C2416]/10"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#2C2416]">
                        <span className="font-medium">{r.name}</span>{" "}
                        <span className="text-[#2C2416]/50">
                          on {r.productSlug}
                        </span>
                        {" · "}{"★".repeat(r.rating)}
                        {r.verified && (
                          <span className="ml-1.5 text-[9px] tracking-[0.1em] uppercase bg-[#7A8450]/15 text-[#5C6B3A] px-1.5 py-0.5 rounded-full">
                            Verified buyer
                          </span>
                        )}
                      </p>
                      {r.text && (
                        <p className="text-[11px] text-[#2C2416]/70 mt-1 leading-relaxed">
                          {r.text}
                        </p>
                      )}
                    </div>
                    <div className="flex gap-1.5 flex-shrink-0">
                      <Button
                        onClick={() => actReview(r.id, "publish")}
                        disabled={reviewActing === r.id}
                        className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full px-3 py-2 h-auto text-[10px] tracking-[0.15em] uppercase"
                      >
                        <Check className="mr-1 h-3 w-3" />
                        {reviewActing === r.id ? "…" : "Publish"}
                      </Button>
                      <Button
                        onClick={() => actReview(r.id, "delete")}
                        disabled={reviewActing === r.id}
                        variant="outline"
                        className="bg-white border-[#B8553C]/30 text-[#B8553C] hover:bg-[#B8553C]/5 rounded-full px-3 py-2 h-auto text-[10px] tracking-[0.15em] uppercase"
                      >
                        <X className="h-3 w-3" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {orders.length === 0 && !loading && (
          <div className="bg-white rounded-sm p-10 text-center">
            <Package className="h-10 w-10 text-[#2C2416]/20 mx-auto mb-3" strokeWidth={1.2} />
            <p className="text-sm text-[#2C2416]/60">
              {showAll ? "No orders yet." : "No orders waiting for verification."}
            </p>
          </div>
        )}

        <div className="space-y-3">
          {orders.map((o) => {
            const isPending = o.status === "PENDING_CONFIRMATION";
            return (
              <div
                key={o.id}
                className={`bg-white rounded-sm p-4 sm:p-5 border-l-4 ${
                  isPending
                    ? "border-l-[#B8860B] shadow-md shadow-[#2C2416]/6"
                    : o.status === "CONFIRMED" || o.status === "PAID"
                    ? "border-l-[#7A8450] opacity-80"
                    : "border-l-[#B8553C] opacity-70"
                }`}
              >
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div>
                    <p className="text-[9px] tracking-[0.25em] uppercase text-[#2C2416]/40">
                      {o.id} · {new Date(o.createdAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}
                    </p>
                    <p className="font-medium text-[#2C2416] text-sm mt-0.5">
                      {o.customerName} ·{" "}
                      <span className="font-[family-name:var(--font-playfair)] text-lg">
                        ₹{(o.amount / 100).toFixed(0)}
                      </span>
                    </p>
                  </div>
                  <span
                    className={`text-[9px] tracking-[0.15em] uppercase px-2 py-1 rounded-full flex-shrink-0 ${
                      isPending
                        ? "bg-[#B8860B]/10 text-[#8C6708]"
                        : o.status === "CONFIRMED" || o.status === "PAID" || o.status === "SHIPPED"
                        ? "bg-[#7A8450]/10 text-[#5C6B3A]"
                        : "bg-[#B8553C]/10 text-[#B8553C]"
                    }`}
                  >
                    {o.status === "PENDING_CONFIRMATION"
                      ? "Verify"
                      : o.status === "CONFIRMED"
                      ? "Confirmed"
                      : o.status === "PAID"
                      ? "Paid"
                      : o.status === "SHIPPED"
                      ? "Shipped"
                      : o.status === "FAILED"
                      ? "Not paid"
                      : o.status}
                  </span>
                </div>

                <p className="text-[11px] text-[#2C2416]/70">
                  {o.items.map((i) => `${i.name} ×${i.quantity}`).join(" · ")}
                </p>

                {/* Payment claimed (PAID = customer tapped "I've Paid") or
                    verified. Cross-check the bank app — "Not paid" vetoes a
                    fake claim (order -> FAILED + customer gets a WhatsApp),
                    otherwise hand it to the courier and mark shipped so the
                    customer's tracking page flips live. */}
                {(o.status === "CONFIRMED" || o.status === "PAID") && (
                  <div className="flex items-center justify-between gap-2 mt-3">
                    <p className="text-[10px] text-[#2C2416]/50 leading-snug">
                      Payment claimed. Cross-check your UPI app, then ship.
                    </p>
                    <div className="flex gap-2 flex-shrink-0">
                      {o.status === "PAID" && (
                        <Button
                          onClick={() => act(o.id, "reject")}
                          disabled={acting === o.id}
                          variant="outline"
                          className="bg-white border-[#B8553C]/30 text-[#B8553C] hover:bg-[#B8553C]/5 rounded-full py-3 px-3 text-[10px] tracking-[0.15em] uppercase"
                        >
                          <X className="mr-1 h-3.5 w-3.5" />
                          {acting === o.id ? "..." : "Not paid"}
                        </Button>
                      )}
                      <Button
                        onClick={() => act(o.id, "ship")}
                        disabled={acting === o.id}
                        variant="outline"
                        className="bg-white border-[#7A8450]/40 text-[#5C6B3A] hover:bg-[#7A8450]/5 rounded-full py-3 px-4 text-[10px] tracking-[0.15em] uppercase"
                      >
                        <Truck className="mr-1.5 h-3.5 w-3.5" />
                        {acting === o.id ? "..." : "Mark shipped"}
                      </Button>
                    </div>
                  </div>
                )}

                {isPending && (
                  <>
                    <p className="text-[10px] text-[#2C2416]/50 mt-1.5 leading-snug">
                      Check your UPI app for a ₹{(o.amount / 100).toFixed(0)} credit from{" "}
                      <strong>{o.customerName}</strong> around the time above. Found it? Confirm.
                    </p>
                    <div className="flex gap-2 mt-3">
                      <Button
                        onClick={() => act(o.id, "confirm")}
                        disabled={acting === o.id}
                        className="flex-1 bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-4 text-[10px] tracking-[0.15em] uppercase"
                      >
                        <Check className="mr-1.5 h-3.5 w-3.5" />
                        {acting === o.id ? "..." : "Payment received — Confirm"}
                      </Button>
                      <Button
                        onClick={() => act(o.id, "reject")}
                        disabled={acting === o.id}
                        variant="outline"
                        className="bg-white border-[#B8553C]/30 text-[#B8553C] hover:bg-[#B8553C]/5 rounded-full py-4 px-4 text-[10px] tracking-[0.15em] uppercase"
                      >
                        <X className="mr-1 h-3.5 w-3.5" />
                        Not received
                      </Button>
                    </div>
                    <a
                      href={`tel:${o.customerPhone}`}
                      className="inline-flex items-center gap-1 text-[10px] text-[#2C2416]/50 hover:text-[#B8553C] mt-2 underline underline-offset-2"
                    >
                      <Phone className="h-3 w-3" />
                      Call {o.customerPhone} if unsure
                    </a>
                  </>
                )}
              </div>
            );
          })}
        </div>

        <p className="text-center text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/40 mt-10">
          Founder tools · HAIR LAB.
        </p>
      </div>
    </div>
  );
}
