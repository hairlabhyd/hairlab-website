"use client";

import { useState, useEffect, useCallback } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Separator } from "@/components/ui/separator";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetDescription,
} from "@/components/ui/sheet";
import { useCart } from "@/lib/cart";
import { UpiPaymentPanel } from "@/components/upi-payment-panel";
import {
  Minus,
  Plus,
  ShoppingBag,
  Trash2,
  X,
  Loader2,
  Lock,
  MapPin,
} from "lucide-react";
import { toast } from "sonner";
import {
  SHIPPING_FREE_THRESHOLD,
  SHIPPING_FEE,
  COD_FEE,
} from "@/lib/pricing";

function formatPrice(paise: number) {
  return `₹${(paise / 100).toFixed(0)}`;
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

const emptyForm = {
  customerName: "",
  customerEmail: "",
  customerPhone: "",
  shippingAddress: "",
  shippingCity: "",
  shippingPincode: "",
  shippingState: "",
};

export function CartDrawer() {
  const {
    items,
    isOpen,
    closeCart,
    updateQuantity,
    removeItem,
    getSubtotal,
    getTotalItems,
    clear,
  } = useCart();

  const router = useRouter();
  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  // "upi"    = Direct UPI (default — works everywhere, founder verifies UTR)
  // "online" = Razorpay (premium auto-verified checkout, shown only if keys configured)
  // "cod"    = Cash on delivery
  const [paymentMethod, setPaymentMethod] = useState<"online" | "upi" | "cod">("upi");
  const [razorpayAvailable, setRazorpayAvailable] = useState(false);
  const [showShippingInfo, setShowShippingInfo] = useState(false);
  const [showCodInfo, setShowCodInfo] = useState(false);
  const [form, setForm] = useState(emptyForm);

  // Signed-in conveniences: prefilled profile + saved addresses.
  const [signedIn, setSignedIn] = useState(false);
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | "new">("new");

  // The live UPI payment overlay (order created, payment pending).
  const [upiOrder, setUpiOrder] = useState<{
    orderId: string;
    upiId: string;
    upiPayee: string;
    amount: number;
  } | null>(null);

  const subtotal = getSubtotal();
  const isFreeShipping = subtotal >= SHIPPING_FREE_THRESHOLD || subtotal === 0;
  const shipping = isFreeShipping ? 0 : SHIPPING_FEE;
  const codFee = paymentMethod === "cod" ? COD_FEE : 0;
  const total = subtotal + shipping + codFee;
  const totalItems = getTotalItems();
  const remainingForFree = SHIPPING_FREE_THRESHOLD - subtotal;

  // Detect whether Razorpay keys are configured on the backend.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/checkout/razorpay-status")
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.available) setRazorpayAvailable(true);
      })
      .catch(() => {/* not available — stay on direct UPI */});
    return () => { cancelled = true; };
  }, []);

  // Load the customer's profile + saved addresses when the checkout
  // opens (guests simply get an empty form — no forced login).
  const loadSession = useCallback(async () => {
    try {
      const res = await fetch("/api/auth/session", { cache: "no-store" });
      const data = await res.json();
      if (data.signedIn) {
        setSignedIn(true);
        setAddresses(data.addresses || []);
        const def = (data.addresses || []).find((a: SavedAddress) => a.isDefault);
        setSelectedAddressId(def ? def.id : data.addresses?.length ? "new" : "new");
        setForm((f) => ({
          ...f,
          customerName: f.customerName || data.profile?.name || "",
          customerEmail: data.profile?.email || f.customerEmail,
          customerPhone: f.customerPhone || data.profile?.phone || "",
          ...(def
            ? {
                shippingAddress: def.address,
                shippingCity: def.city,
                shippingPincode: def.pincode,
                shippingState: def.state,
                customerName: def.customerName || data.profile?.name || "",
                customerPhone: def.phone || data.profile?.phone || "",
              }
            : {}),
        }));
      } else {
        setSignedIn(false);
      }
    } catch {
      /* guest checkout works fine without this */
    }
  }, []);

  useEffect(() => {
    if (checkoutOpen) loadSession();
  }, [checkoutOpen, loadSession]);

  // Buy Now from a product page: the store flags directCheckout —
  // open the checkout sheet immediately (cart sheet is skipped).
  const directCheckout = useCart((s) => s.directCheckout);
  const consumeDirect = useCart((s) => s.consumeDirectCheckout);
  useEffect(() => {
    if (directCheckout) {
      consumeDirect(); // reset the flag
      closeCart();
      setCheckoutOpen(true);
    }
  }, [directCheckout, consumeDirect]);

  function pickAddress(a: SavedAddress) {
    setSelectedAddressId(a.id);
    setForm((f) => ({
      ...f,
      customerName: a.customerName || f.customerName,
      customerPhone: a.phone || f.customerPhone,
      shippingAddress: a.address,
      shippingCity: a.city,
      shippingPincode: a.pincode,
      shippingState: a.state,
    }));
  }

  function startCheckout() {
    if (items.length === 0) {
      toast.error("Your cart is empty");
      return;
    }
    closeCart(); // the cart sheet must not linger under the checkout
    setCheckoutOpen(true);
  }

  function resetCheckout() {
    clear();
    closeCart();
    setCheckoutOpen(false);
    setForm(emptyForm);
    setPaymentMethod("upi");
  }

  // After the UTR reference is submitted: land the customer on the
  // live tracking page (it polls — flips green when the founder
  // verifies the payment).
  function finishUpi(orderId: string) {
    setUpiOrder(null);
    resetCheckout();
    router.push(`/order-confirmation?id=${orderId}`);
  }

  // Razorpay escape hatch: VPN-block, bank decline, or dismissal —
  // create a fresh direct-UPI order for the same cart. The abandoned
  // Razorpay order stays CREATED and auto-expires after 30 min.
  async function fallbackToUpi(reason: string) {
    try {
      const res = await fetch("/api/checkout/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          items: items.map((i) => ({ id: i.id, quantity: i.quantity })),
          paymentMethod: "upi",
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.upi) throw new Error(data.error || "Could not switch to UPI. Please retry.");
      toast.success(`${reason} — switched to direct UPI.`);
      closeCart();
      setCheckoutOpen(false);
      setUpiOrder({
        orderId: data.orderId,
        upiId: data.upiId,
        upiPayee: data.upiPayee,
        amount: data.amount,
      });
    } catch (e: any) {
      toast.error(e.message || "Could not switch to UPI. Please retry.");
    }
  }

  async function handlePayment() {
    if (
      !form.customerName ||
      !form.customerEmail ||
      !form.customerPhone ||
      !form.shippingAddress ||
      !form.shippingCity ||
      !form.shippingPincode ||
      !form.shippingState
    ) {
      toast.error("Please fill in all fields");
      return;
    }
    if (form.customerPhone.replace(/\D/g, "").length < 10) {
      toast.error("Please enter a valid 10-digit phone number");
      return;
    }
    if (!/^\d{6}$/.test(form.shippingPincode.trim())) {
      toast.error("Please enter a valid 6-digit pincode");
      return;
    }

    setProcessing(true);

    try {
      const createRes = await fetch("/api/checkout/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          // The server looks prices up itself — only ids + quantities
          // are sent, so displayed totals always match charged totals.
          items: items.map((i) => ({ id: i.id, quantity: i.quantity })),
          paymentMethod,
        }),
      });

      if (!createRes.ok) {
        let errMsg = "Failed to create order";
        try {
          const err = await createRes.json();
          errMsg = err.error || errMsg;
        } catch {
          errMsg = `Server error (status ${createRes.status})`;
        }
        throw new Error(errMsg);
      }

      const orderData = await createRes.json();

      // COD — confirmed at creation (pay on delivery).
      if (orderData.cod) {
        toast.success("Order placed! Pay on delivery.");
        const orderId = orderData.orderId;
        resetCheckout();
        router.push(`/order-confirmation?id=${orderId}`);
        return;
      }

      // Direct UPI — show the payment panel (QR + intents + UTR).
      // The order stays CREATED until the founder verifies payment.
      if (orderData.upi) {
        closeCart();
        setCheckoutOpen(false);
        setUpiOrder({
          orderId: orderData.orderId,
          upiId: orderData.upiId,
          upiPayee: orderData.upiPayee,
          amount: orderData.amount,
        });
        return;
      }

      // Razorpay hosted checkout — auto-verified via signature.
      if (orderData.key && orderData.razorpayOrderId) {
        await new Promise<void>((resolve, reject) => {
          const rzp = (window as any).Razorpay({
            key: orderData.key,
            amount: orderData.amount,
            currency: orderData.currency || "INR",
            name: "HAIR LAB.",
            description: "Ancient Luxury, Handcrafted",
            image: "/logo.png",
            order_id: orderData.razorpayOrderId,
            prefill: {
              name: form.customerName,
              email: form.customerEmail,
              contact: form.customerPhone,
            },
            theme: { color: "#1A3D2A" },
            handler: async (response: any) => {
              try {
                const verifyRes = await fetch("/api/checkout/verify", {
                  method: "POST",
                  headers: { "Content-Type": "application/json" },
                  body: JSON.stringify({
                    orderId: orderData.orderId,
                    razorpayOrderId: response.razorpay_order_id,
                    razorpayPaymentId: response.razorpay_payment_id,
                    razorpaySignature: response.razorpay_signature,
                    paymentMethod: "online",
                  }),
                });
                if (!verifyRes.ok) {
                  const err = await verifyRes.json().catch(() => ({}));
                  throw new Error(err.error || "Payment verification failed");
                }
                toast.success("Payment successful!");
                const orderId = orderData.orderId;
                resetCheckout();
                router.push(`/order-confirmation?id=${orderId}`);
                resolve();
              } catch (e: any) {
                toast.error(e.message || "Payment verification failed");
                reject(e);
              }
            },
            modal: {
              ondismiss: () => {
                // Customer closed the modal — land them in the
                // direct-UPI flow instead of a dead end.
                fallbackToUpi("Payment window closed");
                resolve();
              },
            },
          });
          rzp.on?.("payment.failed", (resp: any) => {
            toast.error(
              resp?.error?.description || "Razorpay couldn't process it."
            );
            fallbackToUpi("Razorpay issue");
          });
          rzp.open();
        });
        return;
      }

      toast.error("Could not process this payment method. Please choose UPI or COD.");
    } catch (e: any) {
      console.error(e);
      toast.error(e.message || "Something went wrong");
    } finally {
      setProcessing(false);
    }
  }

  return (
    <>
      <Sheet open={isOpen} onOpenChange={(o) => !o && closeCart()}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-md bg-[#F4ECD8] border-l border-[#2C2416]/10 p-0 flex flex-col"
        >
          <SheetHeader className="px-5 py-4 border-b border-[#2C2416]/10 flex flex-row items-center justify-between space-y-0">
            <div>
              <SheetTitle className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416]">
                Your Cart
              </SheetTitle>
              <SheetDescription className="text-[11px] tracking-[0.2em] uppercase text-[#B8553C] mt-1">
                {totalItems} {totalItems === 1 ? "ritual" : "rituals"}
              </SheetDescription>
            </div>
            <button
              onClick={closeCart}
              className="text-[#2C2416]/60 hover:text-[#2C2416] p-1"
              aria-label="Close cart"
            >
              <X className="h-5 w-5" />
            </button>
          </SheetHeader>

          {items.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center px-6 py-16">
              <ShoppingBag
                className="h-12 w-12 text-[#2C2416]/20 mb-4"
                strokeWidth={1}
              />
              <p className="font-[family-name:var(--font-playfair)] text-xl text-[#2C2416]">
                Your cart is empty
              </p>
              <p className="text-sm text-[#2C2416]/60 mt-2">
                Begin your ritual tonight.
              </p>
              <Button
                onClick={closeCart}
                className="mt-6 bg-[#B8553C] hover:bg-[#8C3A24] text-[#F4ECD8] rounded-full px-6 text-[11px] tracking-[0.2em] uppercase"
              >
                Continue shopping
              </Button>
            </div>
          ) : (
            <>
              <div className="px-5 py-3 bg-[#7A8450]/8 border-b border-[#2C2416]/8">
                {remainingForFree > 0 ? (
                  <p className="text-xs text-[#5C6B3A] text-center">
                    Add{" "}
                    <span className="font-medium">
                      {formatPrice(remainingForFree)}
                    </span>{" "}
                    more for free shipping 🍃
                  </p>
                ) : (
                  <p className="text-xs text-[#5C6B3A] text-center font-medium">
                    ✓ You unlocked free shipping!
                  </p>
                )}
              </div>

              <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
                {items.map((item) => (
                  <div key={item.id} className="flex gap-4">
                    <div
                      className="w-20 h-24 rounded-sm flex-shrink-0 overflow-hidden"
                      style={{
                        background: `linear-gradient(135deg, ${item.accentFrom}, ${item.accentTo})`,
                      }}
                    >
                      <img
                        src={item.image}
                        alt={item.name}
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/50">
                        {item.subtitle}
                      </p>
                      <p className="font-[family-name:var(--font-playfair)] text-lg text-[#2C2416] leading-tight">
                        {item.name}
                      </p>
                      <p className="text-sm text-[#B8553C] font-medium mt-1">
                        {formatPrice(item.price)}
                      </p>
                      <div className="flex items-center gap-2 mt-2">
                        <button
                          onClick={() =>
                            updateQuantity(item.id, item.quantity - 1)
                          }
                          className="h-6 w-6 rounded-full border border-[#2C2416]/20 flex items-center justify-center hover:bg-[#2C2416]/5"
                          aria-label="Decrease quantity"
                        >
                          <Minus className="h-3 w-3" />
                        </button>
                        <span className="text-sm font-medium w-5 text-center">
                          {item.quantity}
                        </span>
                        <button
                          onClick={() =>
                            updateQuantity(item.id, item.quantity + 1)
                          }
                          className="h-6 w-6 rounded-full border border-[#2C2416]/20 flex items-center justify-center hover:bg-[#2C2416]/5"
                          aria-label="Increase quantity"
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                        <button
                          onClick={() => removeItem(item.id)}
                          className="ml-auto text-[#2C2416]/40 hover:text-[#B8553C] p-1"
                          aria-label="Remove item"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>

              <div className="border-t border-[#2C2416]/10 px-5 py-4 space-y-3 bg-[#FBF6E9]">
                <div className="flex justify-between text-sm">
                  <span className="text-[#2C2416]/70">Subtotal</span>
                  <span className="font-medium">{formatPrice(subtotal)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-[#2C2416]/70">Shipping</span>
                  <span className="font-medium">
                    {shipping === 0 ? "FREE" : formatPrice(shipping)}
                  </span>
                </div>
                <Separator className="bg-[#2C2416]/10" />
                <div className="flex justify-between items-end">
                  <span className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/60">
                    Total
                  </span>
                  <span className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416]">
                    {formatPrice(total)}
                  </span>
                </div>
                <Button
                  onClick={startCheckout}
                  className="w-full bg-[#B8553C] hover:bg-[#8C3A24] text-[#F4ECD8] rounded-full py-6 text-[12px] tracking-[0.2em] uppercase"
                >
                  Checkout · {formatPrice(total)}
                </Button>
                <p className="text-[10px] text-center text-[#2C2416]/50 flex items-center justify-center gap-1">
                  <Lock className="h-3 w-3" />
                  Secure UPI · Cash on Delivery
                </p>
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>

      {/* Checkout Modal */}
      <Sheet open={checkoutOpen} onOpenChange={setCheckoutOpen}>
        <SheetContent
          side="right"
          className="w-full sm:max-w-md bg-[#F4ECD8] border-l border-[#2C2416]/10 p-0 flex flex-col"
        >
          <SheetHeader className="px-5 py-4 border-b border-[#2C2416]/10 flex flex-row items-center justify-between space-y-0">
            <div>
              <SheetTitle className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416]">
                Checkout
              </SheetTitle>
              <SheetDescription className="text-[11px] tracking-[0.2em] uppercase text-[#B8553C] mt-1">
                {formatPrice(total)} · {totalItems} items
              </SheetDescription>
            </div>
            <button
              onClick={() => setCheckoutOpen(false)}
              className="text-[#2C2416]/60 hover:text-[#2C2416] p-1"
              aria-label="Close checkout"
            >
              <X className="h-5 w-5" />
            </button>
          </SheetHeader>

          <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4">
            <div>
              <h3 className="font-[family-name:var(--font-playfair)] text-lg text-[#2C2416] mb-3">
                Where shall we send your ritual?
              </h3>
            </div>

            {/* Saved addresses (signed-in returning customers) */}
            {signedIn && addresses.length > 0 && (
              <div className="space-y-2">
                <p className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                  Saved addresses
                </p>
                {addresses.map((a) => (
                  <button
                    key={a.id}
                    type="button"
                    onClick={() => pickAddress(a)}
                    className={`w-full text-left p-3 rounded-sm border-2 transition-all ${
                      selectedAddressId === a.id
                        ? "border-[#1A3D2A] bg-[#1A3D2A]/5"
                        : "border-[#2C2416]/10 bg-[#FBF6E9] hover:border-[#2C2416]/25"
                    }`}
                  >
                    <p className="text-xs font-medium text-[#2C2416] flex items-center gap-1.5">
                      <MapPin className="h-3 w-3 text-[#5C6B3A]" />
                      {a.label}
                      {a.isDefault && (
                        <span className="text-[9px] tracking-[0.1em] uppercase bg-[#7A8450]/15 text-[#5C6B3A] px-1.5 rounded">
                          Default
                        </span>
                      )}
                    </p>
                    <p className="text-[11px] text-[#2C2416]/70 mt-1 leading-relaxed">
                      {a.customerName} · {a.address}, {a.city}, {a.state} {a.pincode}
                    </p>
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => {
                    setSelectedAddressId("new");
                    setForm((f) => ({ ...f, shippingAddress: "", shippingCity: "", shippingPincode: "", shippingState: "" }));
                  }}
                  className={`w-full text-left p-3 rounded-sm border-2 transition-all ${
                    selectedAddressId === "new"
                      ? "border-[#1A3D2A] bg-[#1A3D2A]/5"
                      : "border-[#2C2416]/10 bg-[#FBF6E9] hover:border-[#2C2416]/25"
                  }`}
                >
                  <p className="text-xs font-medium text-[#2C2416]">
                    + New address
                  </p>
                </button>
                <Separator className="bg-[#2C2416]/10" />
              </div>
            )}

            <div className="space-y-3">
              <div>
                <Label htmlFor="customerName" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                  Full name
                </Label>
                <Input
                  id="customerName"
                  value={form.customerName}
                  onChange={(e) => setForm({ ...form, customerName: e.target.value })}
                  className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                  placeholder="Your name"
                  autoComplete="name"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="customerEmail" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                    Email
                  </Label>
                  <Input
                    id="customerEmail"
                    type="email"
                    value={form.customerEmail}
                    onChange={(e) => setForm({ ...form, customerEmail: e.target.value })}
                    className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                    placeholder="you@email.com"
                    autoComplete="email"
                  />
                </div>
                <div>
                  <Label htmlFor="customerPhone" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                    Phone
                  </Label>
                  <Input
                    id="customerPhone"
                    type="tel"
                    value={form.customerPhone}
                    onChange={(e) => setForm({ ...form, customerPhone: e.target.value })}
                    className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                    placeholder="10-digit mobile"
                    autoComplete="tel"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="shippingAddress" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                  Address
                </Label>
                <Input
                  id="shippingAddress"
                  value={form.shippingAddress}
                  onChange={(e) => setForm({ ...form, shippingAddress: e.target.value })}
                  className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                  placeholder="Flat / House no, street, area"
                  autoComplete="street-address"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <Label htmlFor="shippingCity" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                    City
                  </Label>
                  <Input
                    id="shippingCity"
                    value={form.shippingCity}
                    onChange={(e) => setForm({ ...form, shippingCity: e.target.value })}
                    className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                    placeholder="Hyderabad"
                    autoComplete="address-level2"
                  />
                </div>
                <div>
                  <Label htmlFor="shippingPincode" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                    Pincode
                  </Label>
                  <Input
                    id="shippingPincode"
                    inputMode="numeric"
                    value={form.shippingPincode}
                    onChange={(e) => setForm({ ...form, shippingPincode: e.target.value })}
                    className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                    placeholder="500029"
                    autoComplete="postal-code"
                  />
                </div>
              </div>

              <div>
                <Label htmlFor="shippingState" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                  State
                </Label>
                <Input
                  id="shippingState"
                  value={form.shippingState}
                  onChange={(e) => setForm({ ...form, shippingState: e.target.value })}
                  className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                  placeholder="Telangana"
                  autoComplete="address-level1"
                />
              </div>
            </div>

            {/* Payment Method Selection */}
            <div className="pt-2 border-t border-[#2C2416]/10">
              <div className="flex items-center justify-between mb-3 pt-2">
                <Label className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                  Payment Method
                </Label>
              </div>

              <div className={`grid gap-2 ${razorpayAvailable ? "grid-cols-3" : "grid-cols-2"}`}>
                {razorpayAvailable && (
                  <button
                    type="button"
                    onClick={() => setPaymentMethod("online")}
                    className={`p-3 rounded-sm border-2 text-left transition-all ${
                      paymentMethod === "online"
                        ? "border-[#1A3D2A] bg-[#1A3D2A]/5"
                        : "border-[#2C2416]/10 bg-[#FBF6E9]"
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-medium text-[#2C2416]">Card / Wallet</span>
                      <span className="text-[9px] text-[#5C6B3A] bg-[#5C6B3A]/10 px-1 rounded">SECURE</span>
                    </div>
                    <p className="text-[10px] text-[#2C2416]/60 mt-1">Razorpay · cards &amp; wallets</p>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setPaymentMethod("upi")}
                  className={`p-3 rounded-sm border-2 text-left transition-all ${
                    paymentMethod === "upi"
                      ? "border-[#1A3D2A] bg-[#1A3D2A]/5"
                      : "border-[#2C2416]/10 bg-[#FBF6E9]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#2C2416]">UPI Direct</span>
                    <span className="text-[9px] text-[#5C6B3A] bg-[#5C6B3A]/10 px-1 rounded">RECOMMENDED</span>
                  </div>
                  <p className="text-[10px] text-[#2C2416]/60 mt-1">PhonePe · GPay · Paytm — never blocked</p>
                </button>

                <button
                  type="button"
                  onClick={() => setPaymentMethod("cod")}
                  className={`p-3 rounded-sm border-2 text-left transition-all ${
                    paymentMethod === "cod"
                      ? "border-[#1A3D2A] bg-[#1A3D2A]/5"
                      : "border-[#2C2416]/10 bg-[#FBF6E9]"
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-[#2C2416]">COD</span>
                    <span className="text-[10px] text-[#B8553C]">
                      +₹30 extra
                    </span>
                  </div>
                  <p className="text-[10px] text-[#2C2416]/60 mt-1">Pay on arrival</p>
                </button>
              </div>

              {paymentMethod === "online" && (
                <p className="text-[10px] text-[#2C2416]/50 mt-2 leading-relaxed italic">
                  Pay via Razorpay — cards, netbanking &amp; wallets, verified instantly. If Razorpay flags your network (&ldquo;VPN&rdquo; error), we automatically switch you to direct UPI.
                </p>
              )}
              {paymentMethod === "upi" && (
                <p className="text-[10px] text-[#2C2416]/50 mt-2 leading-relaxed italic">
                  Pay with PhonePe / GPay / Paytm. After paying, submit your UPI reference — we verify it and confirm your order (usually within a few hours).
                </p>
              )}
              {paymentMethod === "cod" && (
                <p className="text-[10px] text-[#2C2416]/50 mt-2 leading-relaxed italic">
                  COD adds ₹30 to your shipping cost. Tap &ldquo;why ₹30?&rdquo; in the summary to see why.
                </p>
              )}
            </div>

            {/* Order Summary */}
            <div className="pt-3 border-t border-[#2C2416]/10 space-y-2">
              <div className="flex justify-between text-sm">
                <span className="text-[#2C2416]/70">Subtotal</span>
                <span className="font-medium">{formatPrice(subtotal)}</span>
              </div>
              <div className="flex justify-between text-sm items-center">
                <span className="text-[#2C2416]/70 flex items-center gap-2">
                  Shipping
                  <button
                    type="button"
                    onClick={() => setShowShippingInfo(true)}
                    className="text-[10px] tracking-[0.1em] uppercase text-[#B8553C] hover:text-[#8C3A24] underline underline-offset-2"
                  >
                    why ₹59?
                  </button>
                </span>
                <span className="font-medium">
                  {shipping === 0 ? "FREE" : formatPrice(shipping)}
                </span>
              </div>
              {paymentMethod === "cod" && (
                <div className="flex justify-between text-sm items-center">
                  <span className="text-[#2C2416]/70 flex items-center gap-2">
                    COD extra
                    <button
                      type="button"
                      onClick={() => setShowCodInfo(true)}
                      className="text-[10px] tracking-[0.1em] uppercase text-[#B8553C] hover:text-[#8C3A24] underline underline-offset-2"
                    >
                      why ₹30?
                    </button>
                  </span>
                  <span className="font-medium">{formatPrice(codFee)}</span>
                </div>
              )}
              <div className="flex justify-between items-end pt-1">
                <span className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/60">
                  {paymentMethod === "cod" ? "Pay on delivery" : "Pay now"}
                </span>
                <span className="font-[family-name:var(--font-playfair)] text-2xl text-[#2C2416]">
                  {formatPrice(total)}
                </span>
              </div>
            </div>
          </div>

          {/* Shipping Info Popup (Why ₹59?) */}
          {showShippingInfo && (
            <div
              className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#2C2416]/60 backdrop-blur-sm"
              onClick={() => setShowShippingInfo(false)}
            >
              <div
                className="bg-[#F4ECD8] max-w-md w-full rounded-sm shadow-2xl border border-[#B8860B]/30 overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="bg-[#1A3D2A] text-[#F4ECD8] px-5 py-4 flex items-center justify-between">
                  <span className="text-[11px] tracking-[0.3em] uppercase font-medium">
                    Why ₹59 shipping?
                  </span>
                  <button
                    onClick={() => setShowShippingInfo(false)}
                    className="text-[#F4ECD8]/60 hover:text-[#F4ECD8] p-1"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="p-6 space-y-4">
                  <p className="font-[family-name:var(--font-playfair)] italic text-base text-[#2C2416]/85 leading-relaxed">
                    Shipping bottles across India costs real money. We pass on what we pay — no markup, no hidden profit.
                  </p>
                  <ol className="text-sm text-[#2C2416]/85 space-y-2 ml-4 list-decimal">
                    <li>
                      <strong>Courier charges</strong> — Actual rate the courier quotes us. Same for everyone.
                    </li>
                    <li>
                      <strong>Safe packaging</strong> — Bottles wrapped, sealed, protected for the journey.
                    </li>
                    <li>
                      <strong>Hand-packed</strong> — Every order packed by us, by hand.
                    </li>
                    <li>
                      <strong>Transit protection</strong> — If anything goes wrong in transit, we make it right.
                    </li>
                  </ol>
                  <p className="text-sm text-[#2C2416]/75 leading-relaxed pt-2 border-t border-[#2C2416]/10">
                    The ₹59 covers our actual costs. Nothing more.
                  </p>
                  <p className="text-sm text-[#2C2416]/75 leading-relaxed">
                    Spend ₹799 or more → shipping is on us. Our way of saying thank you for trusting us with a bigger order.
                  </p>
                </div>
                <div className="px-6 py-4 bg-[#FBF6E9] border-t border-[#2C2416]/8 flex justify-between items-center">
                  <div className="text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/60">
                    <p>Below ₹799: ₹59</p>
                    <p className="mt-1">₹799+: FREE</p>
                  </div>
                  <Button
                    onClick={() => setShowShippingInfo(false)}
                    size="sm"
                    className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full px-4 text-[10px] tracking-[0.2em] uppercase"
                  >
                    Got it
                  </Button>
                </div>
              </div>
            </div>
          )}

          {/* COD Info Popup (Why ₹30 extra?) */}
          {showCodInfo && (
            <div
              className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-[#2C2416]/60 backdrop-blur-sm"
              onClick={() => setShowCodInfo(false)}
            >
              <div
                className="bg-[#F4ECD8] max-w-md w-full rounded-sm shadow-2xl border border-[#B8860B]/30 overflow-hidden"
                onClick={(e) => e.stopPropagation()}
              >
                <div className="bg-[#1A3D2A] text-[#F4ECD8] px-5 py-4 flex items-center justify-between">
                  <span className="text-[11px] tracking-[0.3em] uppercase font-medium">
                    Why ₹30 extra for COD?
                  </span>
                  <button
                    onClick={() => setShowCodInfo(false)}
                    className="text-[#F4ECD8]/60 hover:text-[#F4ECD8] p-1"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="p-6 space-y-4">
                  <p className="font-[family-name:var(--font-playfair)] italic text-base text-[#2C2416]/85 leading-relaxed">
                    COD has real costs on our side. We pass them on, no markup. Here&apos;s the breakdown:
                  </p>
                  <ol className="text-sm text-[#2C2416]/85 space-y-2 ml-4 list-decimal">
                    <li>
                      <strong>Cash collection</strong> — Couriers charge us to handle and transport cash.
                    </li>
                    <li>
                      <strong>Operational handling</strong> — COD orders need extra processing at every step.
                    </li>
                    <li>
                      <strong>Returns flow</strong> — COD returns involve additional coordination.
                    </li>
                  </ol>
                  <p className="text-sm text-[#2C2416]/75 leading-relaxed pt-2 border-t border-[#2C2416]/10">
                    The ₹30 covers our actual cost. Nothing more.
                  </p>
                  <p className="text-sm text-[#2C2416]/75 leading-relaxed">
                    Pay online → skip the ₹30 entirely.
                  </p>
                </div>
                <div className="px-6 py-4 bg-[#FBF6E9] border-t border-[#2C2416]/8 flex justify-between items-center">
                  <div className="text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/60">
                    <p>Online: ₹59 shipping (or free ₹799+)</p>
                    <p className="mt-1">COD: ₹59 shipping + ₹30 extra</p>
                  </div>
                  <Button
                    onClick={() => setShowCodInfo(false)}
                    size="sm"
                    className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full px-4 text-[10px] tracking-[0.2em] uppercase"
                  >
                    Got it
                  </Button>
                </div>
              </div>
            </div>
          )}

          <div className="border-t border-[#2C2416]/10 px-5 py-4 bg-[#FBF6E9]">
            <Button
              onClick={handlePayment}
              disabled={processing}
              className={`w-full rounded-full py-6 text-[12px] tracking-[0.2em] uppercase transition-all ${
                processing
                  ? "bg-[#2C2416]/20 text-[#2C2416]/40 cursor-not-allowed"
                  : "bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8]"
              }`}
            >
              {processing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Processing...
                </>
              ) : paymentMethod === "cod" ? (
                <>
                  <ShoppingBag className="mr-2 h-4 w-4" />
                  Place Order · {formatPrice(total)} COD
                </>
              ) : paymentMethod === "online" ? (
                <>
                  <Lock className="mr-2 h-4 w-4" />
                  Pay {formatPrice(total)} Securely
                </>
              ) : (
                <>
                  <Lock className="mr-2 h-4 w-4" />
                  Pay {formatPrice(total)} via UPI
                </>
              )}
            </Button>
            <p className="text-[10px] text-center text-[#2C2416]/50 mt-2">
              {paymentMethod === "cod"
                ? "📦 Pay when delivered · 5-10 day delivery"
                : paymentMethod === "online"
                ? "🔒 Razorpay · auto-verified · 5-10 day delivery"
                : "⚡ UPI · order confirmed after we verify your payment"}
            </p>
          </div>
        </SheetContent>
      </Sheet>

      {/* UPI PAYMENT OVERLAY — order created, payment pending. The
          panel holds the QR (desktop), app intents (mobile), copyable
          UPI ID and the UTR submission. Nothing here marks the order
          paid — the founder does that after verifying the credit. */}
      {upiOrder && (
        <div className="fixed inset-0 z-[200] bg-[#1A3D2A] flex flex-col items-center justify-center p-4 sm:p-6 overflow-y-auto">
          <div className="w-full max-w-md flex items-center justify-between mb-3">
            <p className="text-[10px] tracking-[0.3em] uppercase text-[#B8860B]">
              Order placed · payment pending
            </p>
            <button
              type="button"
              onClick={() => {
                setUpiOrder(null);
                resetCheckout();
                router.push(`/order-confirmation?id=${upiOrder.orderId}`);
              }}
              className="text-[#F4ECD8]/60 hover:text-[#F4ECD8] p-1"
              aria-label="Pay later — track order"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
          <UpiPaymentPanel
            orderId={upiOrder.orderId}
            upiId={upiOrder.upiId}
            upiPayee={upiOrder.upiPayee}
            amount={upiOrder.amount}
            onSubmitted={finishUpi}
          />
          <p className="text-[10px] text-[#F4ECD8]/50 mt-4 text-center max-w-md leading-relaxed">
            Closed by mistake? Your order is saved — reopen it anytime from the
            tracking link we emailed you. Help? WhatsApp{" "}
            <strong className="text-[#F4ECD8]/80">+91 76739 03617</strong>
          </p>
        </div>
      )}
    </>
  );
}
