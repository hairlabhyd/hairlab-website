"use client";

import { useCallback, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Check,
  X,
  RefreshCw,
  Lock,
  Package,
  Phone,
  Truck,
  Sparkles,
  Box,
  ClipboardCheck,
  AlertCircle,
  Bell,
  KeyRound,
} from "lucide-react";
import { toast } from "sonner";

// ─────────────────────────────────────────────────────────────────
// FOUNDER DASHBOARD — the default view is everything that needs
// your hands right now: payments to verify (with UTR), payment
// issues, paid orders to prep/ship. Then: today's numbers, every
// order with the full status workflow, review moderation and the
// notification log (what was sent, what failed).
// ─────────────────────────────────────────────────────────────────

interface AdminOrder {
  id: string;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  shippingAddress: string;
  shippingCity: string;
  shippingState: string;
  shippingPincode: string;
  amount: number;
  itemsTotal: number;
  shipping: number;
  codFee: number;
  paymentMethod: string;
  utr?: string;
  status: string;
  createdAt: string;
  items: { name: string; quantity: number; price: number }[];
}

interface Stats {
  orders: number;
  sales: number;
  pendingVerification: number;
  toShip: number;
}

interface NotifLog {
  id: string;
  orderId: string | null;
  channel: string;
  event: string;
  recipient: string;
  sent: boolean;
  error: string | null;
  createdAt: string;
}

interface SystemSettings {
  upi: { configured: boolean; vpa: string; source: "env" | "admin" | "default" };
  telegram: { configured: boolean };
  whatsapp: { configured: boolean; hasToken: boolean; hasPhoneNumberId: boolean };
  razorpay: { configured: boolean; webhookSecret: boolean };
  email: { configured: boolean };
}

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

interface RatingEntry {
  id: string; // "<slug>:<deviceId>"
  slug: string;
  rating: number;
  deviceId: string;
  updatedAt: number; // epoch ms
  product: string;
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

const STATUS_BADGES: Record<string, { label: string; cls: string; bar: string }> = {
  PENDING_CONFIRMATION: { label: "Verify payment", cls: "bg-[#B8860B]/10 text-[#8C6708]", bar: "border-l-[#B8860B] shadow-md shadow-[#2C2416]/6" },
  PAYMENT_ISSUE: { label: "Payment issue", cls: "bg-[#B8553C]/10 text-[#B8553C]", bar: "border-l-[#B8553C]" },
  CREATED: { label: "Awaiting payment", cls: "bg-[#2C2416]/8 text-[#2C2416]/60", bar: "border-l-[#2C2416]/30" },
  FAILED: { label: "Expired / not paid", cls: "bg-[#B8553C]/8 text-[#B8553C]/70", bar: "border-l-[#B8553C]/40 opacity-70" },
  PAID: { label: "Paid", cls: "bg-[#7A8450]/10 text-[#5C6B3A]", bar: "border-l-[#7A8450]" },
  CONFIRMED: { label: "Confirmed", cls: "bg-[#7A8450]/10 text-[#5C6B3A]", bar: "border-l-[#7A8450]" },
  PREPARING: { label: "Preparing", cls: "bg-[#7A8450]/10 text-[#5C6B3A]", bar: "border-l-[#7A8450]" },
  PACKED: { label: "Packed", cls: "bg-[#7A8450]/10 text-[#5C6B3A]", bar: "border-l-[#7A8450]" },
  SHIPPED: { label: "Shipped", cls: "bg-[#1A3D2A]/10 text-[#1A3D2A]", bar: "border-l-[#1A3D2A]" },
  DELIVERED: { label: "Delivered", cls: "bg-[#1A3D2A]/10 text-[#1A3D2A]", bar: "border-l-[#1A3D2A] opacity-70" },
};

const VIEWS: { key: string; label: string }[] = [
  { key: "attention", label: "Needs attention" },
  { key: "all", label: "All orders" },
  { key: "ratings", label: "Ratings" },
  { key: "PENDING_CONFIRMATION", label: "Verify" },
  { key: "PAYMENT_ISSUE", label: "Issues" },
  { key: "PREPARING", label: "Preparing" },
  { key: "PACKED", label: "Packed" },
  { key: "SHIPPED", label: "Shipped" },
  { key: "DELIVERED", label: "Delivered" },
];

export default function AdminOrdersPage() {
  const [passcode, setPasscode] = useState("");
  const [authed, setAuthed] = useState(false);
  const [authError, setAuthError] = useState("");
  const [orders, setOrders] = useState<AdminOrder[]>([]);
  const [stats, setStats] = useState<Stats | null>(null);
  const [logs, setLogs] = useState<NotifLog[]>([]);
  const [loading, setLoading] = useState(false);
  const [acting, setActing] = useState<string | null>(null);
  const [view, setView] = useState("attention");
  const [expanded, setExpanded] = useState<string | null>(null);

  // Settings + reviews (kept from the previous dashboard).
  const [settings, setSettings] = useState<SystemSettings | null>(null);
  const [upiInput, setUpiInput] = useState("");
  const [savingUpi, setSavingUpi] = useState(false);
  const [waTokenInput, setWaTokenInput] = useState("");
  const [runningSetup, setRunningSetup] = useState(false);
  const [setupResult, setSetupResult] = useState<WhatsappSetupResult | null>(null);
  // Ratings — fully automatic (no approval queue); the founder only
  // views them and can delete an abusive entry when necessary.
  const [ratingEntries, setRatingEntries] = useState<RatingEntry[]>([]);
  const [ratingsDurable, setRatingsDurable] = useState(false);
  const [ratingActing, setRatingActing] = useState<string | null>(null);

  const loadRatings = useCallback(async (pc: string) => {
    try {
      const res = await fetch("/api/admin/ratings", {
        headers: { "x-admin-passcode": pc },
      });
      if (res.ok) {
        const data = await res.json();
        setRatingEntries(data.rows || []);
        setRatingsDurable(Boolean(data.durable));
      }
    } catch {
      /* ratings panel is best-effort */
    }
  }, []);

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
    async (pc: string, v: string) => {
      setLoading(true);
      try {
        if (v === "ratings") {
          // Ratings view has no order list — just the ratings panel.
          setOrders([]);
          setAuthed(true);
          setAuthError("");
          await loadRatings(pc);
          return;
        }
        const url = `/api/admin/orders?view=${encodeURIComponent(v)}&logs=1`;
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
        setStats(data.stats || null);
        setLogs(data.logs || []);
        setAuthed(true);
        setAuthError("");
        refreshSettings(pc);
        loadRatings(pc);
      } catch {
        setAuthError("Could not load orders");
      } finally {
        setLoading(false);
      }
    },
    [refreshSettings, loadRatings]
  );

  // Auto-refresh every 30s — new orders appear on their own.
  useEffect(() => {
    if (!authed) return;
    const timer = setInterval(() => load(passcode, view), 30000);
    return () => clearInterval(timer);
  }, [authed, passcode, view, load]);

  async function act(orderId: string, action: string) {
    setActing(orderId + action);
    try {
      const res = await fetch("/api/admin/orders", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-passcode": passcode },
        body: JSON.stringify({ orderId, action }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Action failed — refresh and retry.");
        await load(passcode, view);
        return;
      }
      const friendly: Record<string, string> = {
        confirm: "Payment verified — customer notified ✅",
        reject: "Marked as payment issue — customer notified",
        prepare: "Marked preparing — customer emailed",
        pack: "Marked packed — customer emailed",
        ship: "Marked shipped — customer notified 🚚",
        deliver: "Marked delivered 🎉",
      };
      toast.success(friendly[action] || "Done");
      await load(passcode, view);
    } catch {
      toast.error("Network error — try again.");
    } finally {
      setActing(null);
    }
  }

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
        toast.success("UPI ID saved — checkout + tracking now use it");
        await refreshSettings(passcode);
      } else {
        alert(data.error || "Could not save");
      }
    } finally {
      setSavingUpi(false);
    }
  }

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

  async function removeRating(id: string) {
    setRatingActing(id);
    try {
      const res = await fetch("/api/admin/ratings", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-admin-passcode": passcode,
        },
        body: JSON.stringify({ action: "delete", id }),
      });
      if (!res.ok) throw new Error("Delete failed");
      toast.success("Rating removed.");
      await loadRatings(passcode);
    } catch {
      toast.error("Could not delete the rating — try again.");
    } finally {
      setRatingActing(null);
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
            Founder dashboard
          </h1>
          <p className="text-xs text-[#2C2416]/60 mb-6">
            Verify payments, ship orders, run HAIR LAB.
          </p>
          <input
            type="password"
            value={passcode}
            onChange={(e) => setPasscode(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && load(passcode, view)}
            placeholder="Admin passcode"
            className="w-full bg-white border border-[#2C2416]/15 px-4 py-3 rounded-sm text-sm text-center focus:outline-none focus:ring-2 focus:ring-[#1A3D2A]/40 mb-3"
            autoFocus
          />
          {authError && (
            <p className="text-[11px] text-[#B8553C] mb-3">{authError}</p>
          )}
          <Button
            onClick={() => load(passcode, view)}
            disabled={loading || !passcode}
            className="w-full bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-5 text-[11px] tracking-[0.2em] uppercase"
          >
            {loading ? "Checking..." : "Enter"}
          </Button>
        </div>
      </div>
    );
  }

  const fmt = (paise: number) => `₹${(paise / 100).toFixed(0)}`;
  const ist = (iso: string) =>
    new Date(iso).toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });

  return (
    <div className="min-h-screen bg-[#F4ECD8] px-4 sm:px-6 py-10">
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="flex items-center justify-between mb-5">
          <div>
            <h1 className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416]">
              {VIEWS.find((v) => v.key === view)?.label || "Orders"}
            </h1>
            <p className="text-[11px] text-[#2C2416]/60 mt-1">
              {view === "attention"
                ? "Payments to verify, issues to fix, orders to ship."
                : `${orders.length} order${orders.length === 1 ? "" : "s"}`}
            </p>
          </div>
          <Button
            onClick={() => load(passcode, view)}
            variant="outline"
            className="bg-white border-[#2C2416]/15 text-[#2C2416] rounded-full px-3 text-[10px] tracking-[0.15em] uppercase"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} />
          </Button>
        </div>

        {/* Today's numbers */}
        {stats && (
          <div className="grid grid-cols-4 gap-2 mb-5">
            <div className="bg-white rounded-sm p-3 border border-[#2C2416]/10 text-center">
              <p className="font-[family-name:var(--font-playfair)] text-2xl text-[#1A3D2A]">
                {stats.orders}
              </p>
              <p className="text-[9px] tracking-[0.15em] uppercase text-[#2C2416]/50 mt-0.5">
                Orders today
              </p>
            </div>
            <div className="bg-white rounded-sm p-3 border border-[#2C2416]/10 text-center">
              <p className="font-[family-name:var(--font-playfair)] text-2xl text-[#1A3D2A]">
                {fmt(stats.sales)}
              </p>
              <p className="text-[9px] tracking-[0.15em] uppercase text-[#2C2416]/50 mt-0.5">
                Sales today
              </p>
            </div>
            <div className="bg-white rounded-sm p-3 border border-[#2C2416]/10 text-center">
              <p className={`font-[family-name:var(--font-playfair)] text-2xl ${stats.pendingVerification > 0 ? "text-[#8C6708]" : "text-[#1A3D2A]"}`}>
                {stats.pendingVerification}
              </p>
              <p className="text-[9px] tracking-[0.15em] uppercase text-[#2C2416]/50 mt-0.5">
                To verify
              </p>
            </div>
            <div className="bg-white rounded-sm p-3 border border-[#2C2416]/10 text-center">
              <p className={`font-[family-name:var(--font-playfair)] text-2xl ${stats.toShip > 0 ? "text-[#8C6708]" : "text-[#1A3D2A]"}`}>
                {stats.toShip}
              </p>
              <p className="text-[9px] tracking-[0.15em] uppercase text-[#2C2416]/50 mt-0.5">
                To ship
              </p>
            </div>
          </div>
        )}

        {/* View tabs */}
        <div className="flex gap-1.5 flex-wrap mb-5">
          {VIEWS.map((v) => (
            <button
              key={v.key}
              onClick={() => {
                setView(v.key);
                load(passcode, v.key);
              }}
              className={`text-[9px] tracking-[0.15em] uppercase px-3 py-2 rounded-full transition-colors ${
                view === v.key
                  ? "bg-[#1A3D2A] text-[#F4ECD8]"
                  : "bg-white text-[#2C2416]/60 border border-[#2C2416]/10 hover:text-[#2C2416]"
              }`}
            >
              {v.label}
            </button>
          ))}
        </div>

        {/* System status panel */}
        {settings && (
          <details className="bg-white rounded-sm p-4 sm:p-5 mb-5 border border-[#2C2416]/10">
            <summary className="text-[10px] tracking-[0.25em] uppercase text-[#2C2416]/50 cursor-pointer select-none">
              System status & settings
            </summary>
            <div className="grid gap-2.5 text-[11px] mt-4">
              <StatusRow
                ok={settings.upi.configured}
                label="Direct UPI (legacy) — only relevant for old orders; new checkouts pay via Razorpay"
                hint={settings.upi.vpa}
                fix="No action needed — Razorpay handles all online payments now. This UPI ID only matters if you re-enable the legacy direct-UPI flow."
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
                label="Telegram alerts — every order + payment claim pings you"
                fix="Message @BotFather on Telegram → /newbot → copy the token → send any message to your bot → open api.telegram.org/bot<TOKEN>/getUpdates → copy the chat id → add both as TELEGRAM_BOT_TOKEN + TELEGRAM_CHAT_ID in Vercel."
              />
              <StatusRow
                ok={settings.razorpay.configured}
                label="Razorpay — primary payment gateway (UPI, cards, netbanking, wallets)"
                fix="Vercel → Environment Variables → add RAZORPAY_KEY_ID + RAZORPAY_KEY_SECRET (the Key ID is public, the Key Secret stays server-side)."
              />
              <StatusRow
                ok={settings.email.configured}
                label="Email order confirmations"
                fix="Vercel → Environment Variables → add EMAIL_USER + EMAIL_PASS."
              />
            </div>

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
          </details>
        )}

        {/* RATINGS — fully automatic; the founder only views and
            (if ever needed) deletes. No approval queue exists. */}
        {view === "ratings" && (
          <div className="bg-white rounded-sm p-4 sm:p-5 mb-5 border border-[#B8860B]/25">
            <div className="flex items-start justify-between gap-3 mb-3">
              <div>
                <p className="text-[10px] tracking-[0.25em] uppercase text-[#8C6708]">
                  Customer ratings · {ratingEntries.length} total
                </p>
                <p className="text-[10px] text-[#2C2416]/50 mt-1 leading-relaxed">
                  Customers rate by tapping stars on the product pages — saved
                  instantly, no approval needed. Averages update on the site
                  automatically. Delete only if something is abusive.
                </p>
              </div>
              <span
                className={`text-[9px] tracking-[0.15em] uppercase px-2 py-1 rounded-full flex-shrink-0 ${
                  ratingsDurable
                    ? "bg-[#7A8450]/10 text-[#5C6B3A]"
                    : "bg-[#B8860B]/10 text-[#8C6708]"
                }`}
              >
                {ratingsDurable ? "Permanent" : "Per-server"}
              </span>
            </div>
            {!ratingsDurable && (
              <div className="bg-[#B8860B]/8 border border-[#B8860B]/25 rounded-sm p-3 mb-3">
                <p className="text-[10px] text-[#8C6708] leading-relaxed">
                  Ratings are saved instantly but currently live on each server
                  instance — a recycled server can forget them. To make them
                  permanent: Vercel → this project → Storage → Create Database →
                  Blob (free) → Connect. Nothing else changes; I can verify it
                  for you after.
                </p>
              </div>
            )}
            {ratingEntries.length === 0 ? (
              <p className="text-sm text-[#2C2416]/50 italic py-4 text-center">
                No ratings yet — they appear here the moment customers start
                tapping stars.
              </p>
            ) : (
              <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                {ratingEntries.map((r) => (
                  <div
                    key={r.id}
                    className="bg-[#FBF6E9] rounded-sm p-3 border border-[#2C2416]/10 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-[11px] text-[#2C2416]">
                        <span className="font-medium">{r.product}</span>
                        <span className="text-[#B8860B] ml-1.5">
                          {"★".repeat(r.rating)}
                          <span className="text-[#2C2416]/20">
                            {"★".repeat(5 - r.rating)}
                          </span>
                        </span>
                        <span className="text-[#2C2416]/40 ml-1.5">
                          {new Date(r.updatedAt).toLocaleString("en-IN", {
                            timeZone: "Asia/Kolkata",
                            day: "numeric",
                            month: "short",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </p>
                      <p className="text-[9px] text-[#2C2416]/35 mt-0.5 font-mono truncate">
                        {r.deviceId.slice(0, 13)}…
                      </p>
                    </div>
                    <Button
                      onClick={() => removeRating(r.id)}
                      disabled={ratingActing === r.id}
                      variant="outline"
                      className="bg-white border-[#B8553C]/30 text-[#B8553C] hover:bg-[#B8553C]/5 rounded-full px-3 py-2 h-auto text-[10px] tracking-[0.15em] uppercase flex-shrink-0"
                    >
                      <X className="h-3 w-3" />
                    </Button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Orders */}
        {view !== "ratings" && orders.length === 0 && !loading && (
          <div className="bg-white rounded-sm p-10 text-center">
            <Package className="h-10 w-10 text-[#2C2416]/20 mx-auto mb-3" strokeWidth={1.2} />
            <p className="text-sm text-[#2C2416]/60">
              {view === "attention"
                ? "All clear — nothing needs you right now 🎉"
                : "No orders in this view."}
            </p>
          </div>
        )}

        <div className="space-y-3">
          {view !== "ratings" && orders.map((o) => {
            const badge = STATUS_BADGES[o.status] || {
              label: o.status,
              cls: "bg-[#2C2416]/8 text-[#2C2416]/60",
              bar: "border-l-[#2C2416]/30",
            };
            const isOpen = expanded === o.id;

            return (
              <div
                key={o.id}
                className={`bg-white rounded-sm p-4 sm:p-5 border-l-4 ${badge.bar} border border-[#2C2416]/8`}
              >
                <div className="flex items-start justify-between gap-3 mb-2">
                  <div className="min-w-0">
                    <p className="text-[9px] tracking-[0.25em] uppercase text-[#2C2416]/40">
                      {o.id} · {ist(o.createdAt)}
                    </p>
                    <p className="font-medium text-[#2C2416] text-sm mt-0.5">
                      {o.customerName} ·{" "}
                      <span className="font-[family-name:var(--font-playfair)] text-lg">
                        {fmt(o.amount)}
                      </span>
                      <span className="text-[10px] text-[#2C2416]/50 ml-1.5 uppercase tracking-wider">
                        {o.paymentMethod === "cod"
                          ? "COD"
                          : o.paymentMethod === "upi"
                          ? "UPI direct"
                          : "online"}
                      </span>
                    </p>
                  </div>
                  <span
                    className={`text-[9px] tracking-[0.15em] uppercase px-2 py-1 rounded-full flex-shrink-0 ${badge.cls}`}
                  >
                    {badge.label}
                  </span>
                </div>

                <p className="text-[11px] text-[#2C2416]/70">
                  {o.items.map((i) => `${i.name} ×${i.quantity}`).join(" · ")}
                </p>

                {/* UTR — the thing the founder verifies */}
                {o.paymentMethod === "upi" && o.utr && (
                  <div className="mt-2 bg-[#B8860B]/8 border border-[#B8860B]/25 rounded-sm px-3 py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[9px] tracking-[0.2em] uppercase text-[#8C6708]">
                        UTR submitted by customer
                      </p>
                      <p className="font-mono text-sm font-semibold text-[#2C2416] tracking-wider truncate">
                        {o.utr}
                      </p>
                    </div>
                    <button
                      onClick={() => {
                        navigator.clipboard?.writeText(o.utr || "").catch(() => {});
                        toast.success("UTR copied");
                      }}
                      className="text-[9px] tracking-[0.15em] uppercase bg-[#1A3D2A] text-[#F4ECD8] rounded-sm px-2.5 py-1.5 flex-shrink-0"
                    >
                      Copy
                    </button>
                  </div>
                )}

                {/* PENDING_CONFIRMATION — verify or reject */}
                {o.status === "PENDING_CONFIRMATION" && (
                  <>
                    <p className="text-[10px] text-[#2C2416]/50 mt-2 leading-snug">
                      Open your UPI / bank app, search the UTR above (or match a{" "}
                      {fmt(o.amount)} credit from {o.customerName}). Found it?
                      Confirm — the customer is notified instantly.
                    </p>
                    <div className="flex gap-2 mt-3">
                      <Button
                        onClick={() => act(o.id, "confirm")}
                        disabled={acting !== null}
                        className="flex-1 bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-4 text-[10px] tracking-[0.15em] uppercase"
                      >
                        <Check className="mr-1.5 h-3.5 w-3.5" />
                        {acting === o.id + "confirm" ? "..." : "Payment received — Confirm"}
                      </Button>
                      <Button
                        onClick={() => act(o.id, "reject")}
                        disabled={acting !== null}
                        variant="outline"
                        className="bg-white border-[#B8553C]/30 text-[#B8553C] hover:bg-[#B8553C]/5 rounded-full py-4 px-4 text-[10px] tracking-[0.15em] uppercase"
                      >
                        <X className="mr-1 h-3.5 w-3.5" />
                        {acting === o.id + "reject" ? "..." : "Not received"}
                      </Button>
                    </div>
                  </>
                )}

                {/* PAID / CONFIRMED — fulfilment workflow */}
                {["PAID", "CONFIRMED", "PREPARING", "PACKED"].includes(o.status) && (
                  <div className="flex flex-wrap items-center gap-2 mt-3">
                    {o.status === "PAID" && o.paymentMethod === "upi" && (
                      <Button
                        onClick={() => act(o.id, "reject")}
                        disabled={acting !== null}
                        variant="outline"
                        className="bg-white border-[#B8553C]/30 text-[#B8553C] hover:bg-[#B8553C]/5 rounded-full py-2.5 px-3 text-[10px] tracking-[0.15em] uppercase"
                      >
                        <AlertCircle className="mr-1 h-3 w-3" />
                        Payment issue
                      </Button>
                    )}
                    {!["PREPARING", "PACKED"].includes(o.status) && (
                      <Button
                        onClick={() => act(o.id, "prepare")}
                        disabled={acting !== null}
                        variant="outline"
                        className="bg-white border-[#7A8450]/40 text-[#5C6B3A] hover:bg-[#7A8450]/5 rounded-full py-2.5 px-3 text-[10px] tracking-[0.15em] uppercase"
                      >
                        <Sparkles className="mr-1 h-3 w-3" />
                        {acting === o.id + "prepare" ? "..." : "Preparing"}
                      </Button>
                    )}
                    {!["PACKED"].includes(o.status) && (
                      <Button
                        onClick={() => act(o.id, "pack")}
                        disabled={acting !== null}
                        variant="outline"
                        className="bg-white border-[#7A8450]/40 text-[#5C6B3A] hover:bg-[#7A8450]/5 rounded-full py-2.5 px-3 text-[10px] tracking-[0.15em] uppercase"
                      >
                        <Box className="mr-1 h-3 w-3" />
                        {acting === o.id + "pack" ? "..." : "Packed"}
                      </Button>
                    )}
                    <Button
                      onClick={() => act(o.id, "ship")}
                      disabled={acting !== null}
                      className="bg-[#5C6B3A] hover:bg-[#47542C] text-[#F4ECD8] rounded-full py-2.5 px-4 text-[10px] tracking-[0.15em] uppercase"
                    >
                      <Truck className="mr-1.5 h-3 w-3" />
                      {acting === o.id + "ship" ? "..." : "Mark shipped"}
                    </Button>
                  </div>
                )}

                {/* SHIPPED — deliver */}
                {o.status === "SHIPPED" && (
                  <div className="flex items-center justify-between gap-2 mt-3">
                    <p className="text-[10px] text-[#2C2416]/50 leading-snug">
                      Handed to courier — customer was notified.
                    </p>
                    <Button
                      onClick={() => act(o.id, "deliver")}
                      disabled={acting !== null}
                      className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-2.5 px-4 text-[10px] tracking-[0.15em] uppercase flex-shrink-0"
                    >
                      <Check className="mr-1.5 h-3 w-3" />
                      {acting === o.id + "deliver" ? "..." : "Delivered"}
                    </Button>
                  </div>
                )}

                {/* PAYMENT_ISSUE — resolved later? */}
                {o.status === "PAYMENT_ISSUE" && (
                  <div className="flex items-center justify-between gap-2 mt-3">
                    <p className="text-[10px] text-[#B8553C]/80 leading-snug">
                      Customer was asked to reach out. Found the credit after
                      all? Confirm here.
                    </p>
                    <Button
                      onClick={() => act(o.id, "confirm")}
                      disabled={acting !== null}
                      className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-2.5 px-4 text-[10px] tracking-[0.15em] uppercase flex-shrink-0"
                    >
                      <Check className="mr-1.5 h-3 w-3" />
                      {acting === o.id + "confirm" ? "..." : "Found it — Confirm"}
                    </Button>
                  </div>
                )}

                {/* Expand: full customer details */}
                <button
                  onClick={() => setExpanded(isOpen ? null : o.id)}
                  className="mt-2.5 text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/40 hover:text-[#2C2416]"
                >
                  {isOpen ? "Hide details" : "Customer details"}
                </button>

                {isOpen && (
                  <div className="mt-2 bg-[#FBF6E9] rounded-sm p-3.5 text-[11px] text-[#2C2416]/80 space-y-1.5 border border-[#2C2416]/10">
                    <p><strong>{o.customerName}</strong> · {o.customerPhone} · {o.customerEmail}</p>
                    <p>
                      {o.shippingAddress}, {o.shippingCity}, {o.shippingState} {o.shippingPincode}
                    </p>
                    <p className="text-[#2C2416]/60 pt-1 border-t border-[#2C2416]/10">
                      Items {fmt(o.itemsTotal)} · Shipping {o.shipping === 0 ? "FREE" : fmt(o.shipping)}
                      {o.codFee > 0 ? ` · COD fee ${fmt(o.codFee)}` : ""} · Total {fmt(o.amount)}
                    </p>
                    <a
                      href={`tel:${o.customerPhone}`}
                      className="inline-flex items-center gap-1 text-[10px] text-[#2C2416]/60 hover:text-[#B8553C] underline underline-offset-2"
                    >
                      <Phone className="h-3 w-3" />
                      Call {o.customerPhone}
                    </a>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {/* Notification log */}
        <div className="bg-white rounded-sm p-4 sm:p-5 mt-6 border border-[#2C2416]/10">
          <p className="text-[10px] tracking-[0.25em] uppercase text-[#2C2416]/50 mb-3 flex items-center gap-2">
            <Bell className="h-3.5 w-3.5" />
            Notification log · last 30
          </p>
          {logs.length === 0 ? (
            <p className="text-[11px] text-[#2C2416]/50 py-3 text-center">
              No notifications yet — they appear here as orders come in.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {logs.map((l) => (
                <div
                  key={l.id}
                  className={`text-[10px] leading-relaxed px-2.5 py-2 rounded-sm border ${
                    l.sent
                      ? "bg-[#FBF6E9] border-[#2C2416]/8 text-[#2C2416]/70"
                      : "bg-[#B8553C]/5 border-[#B8553C]/20 text-[#B8553C]"
                  }`}
                >
                  <p className="flex items-center gap-1.5 flex-wrap">
                    <span className={`h-1.5 w-1.5 rounded-full flex-shrink-0 ${l.sent ? "bg-[#5C6B3A]" : "bg-[#B8553C]"}`} />
                    <span className="font-mono">{l.orderId || "—"}</span>
                    <span className="uppercase tracking-wider">{l.channel}</span>
                    <span>· {l.event}</span>
                    <span className="text-[#2C2416]/40 ml-auto">{ist(l.createdAt)}</span>
                  </p>
                  {!l.sent && l.error && (
                    <p className="mt-0.5 ml-3">{l.error}</p>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <p className="text-center text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/40 mt-10">
          Founder tools · HAIR LAB.
        </p>
      </div>
    </div>
  );
}
