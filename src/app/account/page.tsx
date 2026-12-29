"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  customerJourney,
  statusBadge,
  type OrderStatus,
} from "@/lib/order-state";
import {
  User,
  Package,
  MapPin,
  LogOut,
  Plus,
  Trash2,
  Loader2,
  ArrowLeft,
  Clock,
  Check,
  Star,
} from "lucide-react";
import { toast } from "sonner";

// ─────────────────────────────────────────────────────────────────
// ACCOUNT — sign in with an emailed code (no passwords). Guests can
// always checkout without an account; signing in just adds saved
// addresses, prefill and order history. Orders placed as a guest
// with the same email appear here after signing in.
// ─────────────────────────────────────────────────────────────────

interface AccountOrder {
  id: string;
  amount: number;
  paymentMethod: "online" | "cod" | "upi";
  status: OrderStatus;
  createdAt: string;
  items: { name: string; quantity: number; price: number }[];
}

interface SavedAddress {
  id: string;
  label: string;
  customerName: string;
  phone: string;
  address: string;
  city: string;
  pincode: string;
  state: string;
  isDefault: boolean;
}

export default function AccountPage() {
  // ── Sign-in state ──
  const [signedIn, setSignedIn] = useState<boolean | null>(null);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [otpSent, setOtpSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [authError, setAuthError] = useState("");

  // ── Account data ──
  const [profile, setProfile] = useState<{ email: string; name: string; phone: string } | null>(null);
  const [orders, setOrders] = useState<AccountOrder[]>([]);
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);

  // ── New address form ──
  const [showAddrForm, setShowAddrForm] = useState(false);
  const [addrSaving, setAddrSaving] = useState(false);
  const [addr, setAddr] = useState({
    label: "Home",
    customerName: "",
    phone: "",
    address: "",
    city: "",
    pincode: "",
    state: "",
  });

  const loadAccount = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session", { cache: "no-store" });
      const data = await res.json();
      if (data.signedIn) {
        setSignedIn(true);
        setProfile(data.profile);
        setOrders(data.orders || []);
        setAddresses(data.addresses || []);
      } else {
        setSignedIn(false);
      }
    } catch {
      setSignedIn(false);
    }
  }, []);

  useEffect(() => {
    loadAccount();
  }, [loadAccount]);

  async function sendOtp() {
    if (!/^\S+@\S+\.\S+$/.test(email.trim())) {
      setAuthError("Please enter a valid email address");
      return;
    }
    setBusy(true);
    setAuthError("");
    try {
      const res = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not send the code");
      setOtpSent(true);
      toast.success("Code sent — check your email (spam folder too)");
    } catch (e: any) {
      setAuthError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function verifyCode() {
    if (code.trim().length !== 6) {
      setAuthError("Enter the 6-digit code from your email");
      return;
    }
    setBusy(true);
    setAuthError("");
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: email.trim(), code: code.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Wrong code");
      toast.success("Signed in!");
      setCode("");
      setOtpSent(false);
      await loadAccount();
    } catch (e: any) {
      setAuthError(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function logout() {
    await fetch("/api/auth/session", { method: "DELETE" }).catch(() => {});
    setSignedIn(false);
    setProfile(null);
    setOrders([]);
    setAddresses([]);
    setEmail("");
    setCode("");
    setOtpSent(false);
    toast.success("Signed out");
  }

  async function saveAddress() {
    if (
      !addr.customerName ||
      !addr.phone ||
      !addr.address ||
      !addr.city ||
      !/^\d{6}$/.test(addr.pincode) ||
      !addr.state
    ) {
      toast.error("Please fill all fields (pincode must be 6 digits)");
      return;
    }
    setAddrSaving(true);
    try {
      const res = await fetch("/api/account/addresses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "add", ...addr, makeDefault: addresses.length === 0 }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save");
      setAddresses(data.addresses || []);
      setShowAddrForm(false);
      setAddr({ label: "Home", customerName: "", phone: "", address: "", city: "", pincode: "", state: "" });
      toast.success("Address saved");
    } catch (e: any) {
      toast.error(e.message);
    } finally {
      setAddrSaving(false);
    }
  }

  async function removeAddress(id: string) {
    try {
      const res = await fetch("/api/account/addresses", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "delete", id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not delete");
      setAddresses(data.addresses || []);
    } catch (e: any) {
      toast.error(e.message);
    }
  }

  // ── Loading ──
  if (signedIn === null) {
    return (
      <div className="min-h-screen bg-[#F4ECD8] flex items-center justify-center">
        <Loader2 className="h-8 w-8 text-[#7A8450] animate-spin" />
      </div>
    );
  }

  // ── Sign-in view ──
  if (!signedIn) {
    return (
      <div className="min-h-screen bg-[#F4ECD8] flex items-center justify-center px-5 py-12">
        <div className="max-w-sm w-full">
          <div className="text-center mb-8">
            <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-[#1A3D2A] text-[#F4ECD8] mb-5">
              <User className="h-7 w-7" strokeWidth={1.8} />
            </div>
            <h1 className="font-[family-name:var(--font-playfair)] text-3xl text-[#2C2416]">
              Your account
            </h1>
            <p className="text-sm text-[#2C2416]/60 mt-3 leading-relaxed">
              Sign in with an emailed code — track orders, save addresses,
              checkout faster. No password to remember.
            </p>
          </div>

          <div className="bg-white rounded-sm shadow-lg shadow-[#2C2416]/8 p-6 space-y-4">
            {!otpSent ? (
              <>
                <div>
                  <Label htmlFor="email" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                    Email
                  </Label>
                  <Input
                    id="email"
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && sendOtp()}
                    placeholder="you@email.com"
                    className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                    autoFocus
                  />
                </div>
                {authError && (
                  <p className="text-[11px] text-[#B8553C]">{authError}</p>
                )}
                <Button
                  onClick={sendOtp}
                  disabled={busy}
                  className="w-full bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-5 text-[11px] tracking-[0.2em] uppercase"
                >
                  {busy ? "Sending…" : "Email me a sign-in code"}
                </Button>
              </>
            ) : (
              <>
                <p className="text-sm text-[#2C2416]/80 leading-relaxed">
                  We sent a 6-digit code to{" "}
                  <strong className="text-[#2C2416]">{email.trim()}</strong>.
                  It expires in 10 minutes.
                </p>
                <div>
                  <Label htmlFor="code" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                    Sign-in code
                  </Label>
                  <Input
                    id="code"
                    inputMode="numeric"
                    value={code}
                    onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                    onKeyDown={(e) => e.key === "Enter" && verifyCode()}
                    placeholder="••••••"
                    className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1 text-center text-2xl tracking-[0.5em] font-mono"
                    autoFocus
                  />
                </div>
                {authError && (
                  <p className="text-[11px] text-[#B8553C]">{authError}</p>
                )}
                <Button
                  onClick={verifyCode}
                  disabled={busy}
                  className="w-full bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full py-5 text-[11px] tracking-[0.2em] uppercase"
                >
                  {busy ? "Checking…" : "Sign in"}
                </Button>
                <button
                  onClick={() => {
                    setOtpSent(false);
                    setAuthError("");
                  }}
                  className="w-full text-center text-[11px] text-[#2C2416]/50 hover:text-[#2C2416] underline underline-offset-2"
                >
                  Use a different email / resend
                </button>
              </>
            )}
          </div>

          <p className="text-center text-[10px] text-[#2C2416]/50 mt-5 leading-relaxed">
            You can also checkout as a guest — an account is never required
            to buy.
          </p>
          <p className="text-center mt-4">
            <a href="/" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/60 hover:text-[#2C2416]">
              ← Back to shop
            </a>
          </p>
        </div>
      </div>
    );
  }

  // ── Signed-in view ──
  return (
    <div className="min-h-screen bg-[#F4ECD8] px-5 py-10">
      <div className="max-w-2xl mx-auto">
        {/* Header */}
        <div className="flex items-start justify-between mb-8">
          <div>
            <p className="text-[10px] tracking-[0.3em] uppercase text-[#B8860B] mb-1">
              Your account
            </p>
            <h1 className="font-[family-name:var(--font-playfair)] text-3xl text-[#2C2416]">
              {profile?.name ? `Namaste, ${profile.name.split(" ")[0]}` : "Namaste 🍃"}
            </h1>
            <p className="text-sm text-[#2C2416]/60 mt-1">{profile?.email}</p>
          </div>
          <button
            onClick={logout}
            className="inline-flex items-center gap-1.5 text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/60 hover:text-[#B8553C] border border-[#2C2416]/15 rounded-full px-3 py-2"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>

        {/* Order history */}
        <div className="bg-white rounded-sm shadow-lg shadow-[#2C2416]/8 p-5 sm:p-6 mb-6">
          <p className="text-[10px] tracking-[0.25em] uppercase text-[#2C2416]/60 mb-4 flex items-center gap-2">
            <Package className="h-3.5 w-3.5" />
            Your orders
          </p>
          {orders.length === 0 ? (
            <div className="text-center py-8">
              <Package className="h-10 w-10 text-[#2C2416]/15 mx-auto mb-3" strokeWidth={1.2} />
              <p className="text-sm text-[#2C2416]/60">
                No orders yet — your ritual awaits.
              </p>
              <p className="text-[11px] text-[#2C2416]/45 mt-1">
                Orders placed with this email appear here automatically.
              </p>
              <Button
                asChild
                className="mt-4 bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full px-6 text-[10px] tracking-[0.2em] uppercase"
              >
                <a href="/#shop">Shop the rituals</a>
              </Button>
            </div>
          ) : (
            <div className="space-y-3">
              {orders.map((o) => {
                const badge = statusBadge(o.status);
                const journey = customerJourney(o.status, { paymentMethod: o.paymentMethod });
                return (
                  <a
                    key={o.id}
                    href={`/order-confirmation?id=${o.id}`}
                    className="block bg-[#FBF6E9] rounded-sm p-4 border border-[#2C2416]/10 hover:border-[#1A3D2A]/30 transition-colors"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <p className="font-mono text-[11px] text-[#2C2416]/60">
                          {o.id} ·{" "}
                          {new Date(o.createdAt).toLocaleDateString("en-IN", {
                            day: "numeric",
                            month: "short",
                            year: "numeric",
                          })}
                        </p>
                        <p className="text-sm text-[#2C2416] mt-1 truncate">
                          {o.items.map((i) => `${i.name} ×${i.quantity}`).join(" · ")}
                        </p>
                        <p className="text-[11px] text-[#2C2416]/60 mt-1">
                          {journey.steps.find((s) => s.state === "active")?.label ||
                            (o.status === "DELIVERED" ? "Delivered" : journey.headline)}
                        </p>
                      </div>
                      <div className="flex-shrink-0 text-right">
                        <p className="font-[family-name:var(--font-playfair)] text-lg text-[#2C2416]">
                          ₹{(o.amount / 100).toFixed(0)}
                        </p>
                        <span
                          className={`inline-block mt-1 text-[9px] tracking-[0.15em] uppercase px-2 py-1 rounded-full ${
                            badge.tone === "gold"
                              ? "bg-[#B8860B]/10 text-[#8C6708]"
                              : badge.tone === "green"
                              ? "bg-[#7A8450]/10 text-[#5C6B3A]"
                              : badge.tone === "red"
                              ? "bg-[#B8553C]/10 text-[#B8553C]"
                              : "bg-[#2C2416]/8 text-[#2C2416]/50"
                          }`}
                        >
                          {badge.label}
                        </span>
                      </div>
                    </div>
                  </a>
                );
              })}
            </div>
          )}
        </div>

        {/* Saved addresses */}
        <div className="bg-white rounded-sm shadow-lg shadow-[#2C2416]/8 p-5 sm:p-6">
          <div className="flex items-center justify-between mb-4">
            <p className="text-[10px] tracking-[0.25em] uppercase text-[#2C2416]/60 flex items-center gap-2">
              <MapPin className="h-3.5 w-3.5" />
              Saved addresses
            </p>
            <button
              onClick={() => setShowAddrForm(!showAddrForm)}
              className="inline-flex items-center gap-1 text-[10px] tracking-[0.15em] uppercase text-[#5C6B3A] hover:text-[#1A3D2A]"
            >
              <Plus className="h-3.5 w-3.5" />
              Add
            </button>
          </div>

          {addresses.length === 0 && !showAddrForm && (
            <p className="text-sm text-[#2C2416]/60 py-4 text-center">
              No saved addresses yet — add one for one-tap checkout.
            </p>
          )}

          <div className="space-y-3">
            {addresses.map((a) => (
              <div
                key={a.id}
                className="bg-[#FBF6E9] rounded-sm p-4 border border-[#2C2416]/10"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-[#2C2416] flex items-center gap-1.5 flex-wrap">
                      {a.label}
                      {a.isDefault && (
                        <span className="text-[9px] tracking-[0.1em] uppercase bg-[#7A8450]/15 text-[#5C6B3A] px-1.5 rounded">
                          Default
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-[#2C2416]/70 mt-1 leading-relaxed">
                      {a.customerName} · {a.phone}
                      <br />
                      {a.address}, {a.city}, {a.state} {a.pincode}
                    </p>
                  </div>
                  <button
                    onClick={() => removeAddress(a.id)}
                    className="flex-shrink-0 text-[#2C2416]/40 hover:text-[#B8553C] p-1"
                    aria-label={`Delete ${a.label} address`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>

          {showAddrForm && (
            <div className="mt-4 bg-[#FBF6E9] rounded-sm p-4 border border-[#B8860B]/30 space-y-3">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/70">Label</Label>
                  <Input
                    value={addr.label}
                    onChange={(e) => setAddr({ ...addr, label: e.target.value })}
                    placeholder="Home / Office"
                    className="bg-white border-[#2C2416]/15 mt-1 h-9 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/70">Full name</Label>
                  <Input
                    value={addr.customerName}
                    onChange={(e) => setAddr({ ...addr, customerName: e.target.value })}
                    placeholder="Receiver's name"
                    className="bg-white border-[#2C2416]/15 mt-1 h-9 text-sm"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/70">Phone</Label>
                  <Input
                    value={addr.phone}
                    onChange={(e) => setAddr({ ...addr, phone: e.target.value })}
                    placeholder="10-digit mobile"
                    inputMode="tel"
                    className="bg-white border-[#2C2416]/15 mt-1 h-9 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/70">Pincode</Label>
                  <Input
                    value={addr.pincode}
                    onChange={(e) => setAddr({ ...addr, pincode: e.target.value.replace(/\D/g, "").slice(0, 6) })}
                    placeholder="500029"
                    inputMode="numeric"
                    className="bg-white border-[#2C2416]/15 mt-1 h-9 text-sm"
                  />
                </div>
              </div>
              <div>
                <Label className="text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/70">Address</Label>
                <Input
                  value={addr.address}
                  onChange={(e) => setAddr({ ...addr, address: e.target.value })}
                  placeholder="Flat / House no, street, area"
                  className="bg-white border-[#2C2416]/15 mt-1 h-9 text-sm"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label className="text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/70">City</Label>
                  <Input
                    value={addr.city}
                    onChange={(e) => setAddr({ ...addr, city: e.target.value })}
                    placeholder="Hyderabad"
                    className="bg-white border-[#2C2416]/15 mt-1 h-9 text-sm"
                  />
                </div>
                <div>
                  <Label className="text-[10px] tracking-[0.15em] uppercase text-[#2C2416]/70">State</Label>
                  <Input
                    value={addr.state}
                    onChange={(e) => setAddr({ ...addr, state: e.target.value })}
                    placeholder="Telangana"
                    className="bg-white border-[#2C2416]/15 mt-1 h-9 text-sm"
                  />
                </div>
              </div>
              <div className="flex gap-2 pt-1">
                <Button
                  onClick={saveAddress}
                  disabled={addrSaving}
                  className="flex-1 bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full text-[10px] tracking-[0.2em] uppercase"
                >
                  {addrSaving ? "Saving…" : "Save address"}
                </Button>
                <Button
                  onClick={() => setShowAddrForm(false)}
                  variant="outline"
                  className="bg-white border-[#2C2416]/15 text-[#2C2416] rounded-full px-5 text-[10px] tracking-[0.2em] uppercase"
                >
                  Cancel
                </Button>
              </div>
            </div>
          )}
        </div>

        <p className="text-center mt-8">
          <a href="/" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/60 hover:text-[#2C2416]">
            ← Continue shopping
          </a>
        </p>
      </div>
    </div>
  );
}
