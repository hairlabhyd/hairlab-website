"use client";

import { useState, useEffect, useCallback, useRef } from "react";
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
import { ensureRazorpay } from "@/lib/razorpay-client";
import {
  saveActiveCheckout,
  clearActiveCheckout,
  RESUME_CHECKOUT_EVENT,
  type ActiveCheckout,
} from "@/lib/checkout-session";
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
import { products } from "@/lib/products";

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
  // "online" = Razorpay Standard Checkout (PRIMARY — UPI intent + QR
  //            + cards + netbanking + wallets, auto-verified server-side)
  // "cod"    = Cash on delivery
  const [paymentMethod, setPaymentMethod] = useState<"online" | "cod">("online");
  const [razorpayAvailable, setRazorpayAvailable] = useState(true);
  const [showShippingInfo, setShowShippingInfo] = useState(false);
  const [showCodInfo, setShowCodInfo] = useState(false);
  const [form, setForm] = useState(emptyForm);
  // Set when the server reports this exact cart was already paid for
  // recently — we show a clear dialog instead of charging twice.
  const [alreadyPaidOrder, setAlreadyPaidOrder] = useState<{
    orderId: string;
    amount: number;
  } | null>(null);
  // Synchronous re-entrancy guard: `disabled={processing}` alone lags
  // one render, so a rapid triple-tap could fire three identical
  // requests before the button visually disabled. The server dedups
  // anyway, but we simply never send duplicates.
  const payingRef = useRef(false);

  // Signed-in conveniences: prefilled profile + saved addresses.
  const [signedIn, setSignedIn] = useState(false);
  const [addresses, setAddresses] = useState<SavedAddress[]>([]);
  const [selectedAddressId, setSelectedAddressId] = useState<string | "new">("new");

  const subtotal = getSubtotal();
  const isFreeShipping = subtotal >= SHIPPING_FREE_THRESHOLD || subtotal === 0;
  const shipping = isFreeShipping ? 0 : SHIPPING_FEE;
  const codFee = paymentMethod === "cod" ? COD_FEE : 0;
  const total = subtotal + shipping + codFee;
  const totalItems = getTotalItems();
  const remainingForFree = SHIPPING_FREE_THRESHOLD - subtotal;

  // Detect whether Razorpay keys are configured on the backend. Keys
  // present → online is the default. Keys missing (rare, misconfig) →
  // fall back to COD and say so — checkout must never dead-end.
  useEffect(() => {
    let cancelled = false;
    fetch("/api/checkout/razorpay-status")
      .then((r) => r.json())
      .then((d) => {
        if (cancelled) return;
        if (d.available) {
          setRazorpayAvailable(true);
        } else {
          setRazorpayAvailable(false);
          setPaymentMethod("cod");
        }
      })
      .catch(() => {/* keep online default; create-order guards anyway */});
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
    if (checkoutOpen) {
      loadSession();
      // Pre-warm the gateway script the moment the checkout opens —
      // by the time the customer taps Pay Now, checkout.js is ready
      // even on slow connections (the #1 live failure we fixed).
      void ensureRazorpay();
    }
  }, [checkoutOpen, loadSession]);

  // Recovery banner → reopen this checkout prefilled with the saved
  // order's details. The server reuses the SAME order (no duplicates,
  // no second charge) — the customer just confirms and pays.
  useEffect(() => {
    const onResume = (e: Event) => {
      const detail = (e as CustomEvent).detail?.session as
        | ActiveCheckout
        | undefined;
      closeCart();
      if (detail?.form) {
        setForm((f) => ({ ...f, ...detail.form }));
      }
      // Cart got cleared while they were away? Bring the saved items
      // back (at today's catalog prices — the server re-prices anyway)
      // so "Complete payment" is always actually payable.
      if (detail?.items?.length && useCart.getState().items.length === 0) {
        for (const line of detail.items) {
          const product = products.find((p) => p.id === line.id);
          if (product && !product.hidden) {
            useCart
              .getState()
              .addItem(
                {
                  id: product.id,
                  slug: product.slug,
                  name: product.name,
                  subtitle: product.subtitle,
                  price: product.price,
                  image: product.image,
                  accentFrom: product.accentFrom,
                  accentTo: product.accentTo,
                },
                line.quantity
              );
          }
        }
      }
      setPaymentMethod("online");
      setCheckoutOpen(true);
    };
    window.addEventListener(RESUME_CHECKOUT_EVENT, onResume);
    return () => window.removeEventListener(RESUME_CHECKOUT_EVENT, onResume);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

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
    setPaymentMethod("online");
  }

  async function handlePayment(forceNew = false) {
    if (payingRef.current) return; // rapid double-tap — already running
    payingRef.current = true;
    try {
      await doPayment(forceNew);
    } finally {
      payingRef.current = false;
    }
  }

  async function doPayment(forceNew = false) {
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
      // ── Gateway readiness gate (the #1 live failure, fixed) ──
      // checkout.js loads async; on slow networks it may not be ready
      // yet. Calling window.Razorpay() anyway crashed with a raw
      // "window.Razorpay is not a function" toast and the customer
      // was stranded on this page. Wait for the script (with retry);
      // only proceed when the modal can actually open.
      if (paymentMethod === "online") {
        const gatewayReady = await ensureRazorpay();
        if (!gatewayReady) {
          toast.error(
            "We couldn't load the payment window — this is usually a slow or filtered connection. Check your internet and try again, or choose Cash on Delivery.",
            { duration: 7000 }
          );
          return; // cart + form stay exactly as they are
        }
      }

      const createRes = await fetch("/api/checkout/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...form,
          // The server looks prices up itself — only ids + quantities
          // are sent, so displayed totals always match charged totals.
          items: items.map((i) => ({ id: i.id, quantity: i.quantity })),
          paymentMethod,
          // "Buy another" after the already-paid dialog: skip the
          // paid-order guard and place a genuinely fresh order.
          forceNew,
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

      // ── Already paid for this exact cart (double-charge guard) ──
      // The customer paid, lost the confirmation page (UPI-app round
      // trip, reload), came back and tried the same cart again. Never
      // open a second charge for it — show the paid order instead.
      if (orderData.alreadyPaid) {
        setAlreadyPaidOrder({
          orderId: orderData.orderId,
          amount: orderData.amount,
        });
        return; // finally { setProcessing(false) }
      }

      // Razorpay hosted checkout — the PRIMARY payment journey.
      // On mobile the customer can pick a UPI app (intent opens with
      // the amount prefilled and returns here), on desktop UPI shows a
      // QR; cards / netbanking / wallets all live in the same modal.
      // Verification happens server-side the moment the modal returns.
      if (orderData.key && orderData.razorpayOrderId) {
        // Remember the in-flight order so a page reload or UPI-app
        // round trip can be recovered (banner / auto-redirect) instead
        // of stranding the customer on a homepage that forgot them.
        saveActiveCheckout({
          orderId: orderData.orderId,
          amount: orderData.amount,
          form: { ...form },
          items: items.map((i) => ({ id: i.id, quantity: i.quantity })),
          createdAt: Date.now(),
        });
        await new Promise<void>((resolve) => {
          let settled = false;
          const settle = () => {
            if (settled) return;
            settled = true;
            clearTimeout(safety);
            resolve();
          };
          // Safety net: if the gateway neither succeeds, fails nor
          // dismisses within 3 minutes (script hiccup, mobile app
          // switch gone wrong), un-stick the button so the customer
          // is never trapped on an eternal "Processing…" spinner.
          const safety = setTimeout(() => {
            if (settled) return;
            toast.info(
              "The payment window took too long to respond. Your order is saved — if you already paid, check your order from the link in your email; otherwise tap Pay Now again.",
              { duration: 9000 }
            );
            settle();
          }, 180000);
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
            notes: { internalOrderId: orderData.orderId },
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
                clearActiveCheckout(); // paid — nothing left to recover
                resetCheckout();
                router.push(`/order-confirmation?id=${orderId}`);
                settle();
              } catch (e: any) {
                toast.error(
                  e.message ||
                    "We couldn't verify this payment. If money left your account it is safe — WhatsApp us and we'll sort it out."
                );
                // Checkout stays open with the cart intact — the order
                // is saved; tapping Pay Now reuses it, no duplicates.
                settle();
              }
            },
            modal: {
              ondismiss: () => {
                // Customer closed the modal — no dead end, no duplicate
                // orders: the saved order is reused when they tap Pay
                // Now again (still open in this sheet).
                toast.info(
                  "Payment window closed — your order is saved. Tap Pay Now when you're ready."
                );
                settle();
              },
            },
          });
          rzp.on?.("payment.failed", (resp: any) => {
            toast.error(
              (resp?.error?.description
                ? `${resp.error.description} — `
                : "") +
                "no money was taken. Try another method, or choose Cash on Delivery.",
              { duration: 7000 }
            );
          });
          rzp.open();
        });
        return;
      }

      toast.error("Could not start the payment. Please try again, or choose Cash on Delivery.");
    } catch (e: any) {
      console.error(e);
      // Never surface raw internals (e.g. TypeErrors) to a customer.
      const raw = String(e?.message || "");
      const msg = /Razorpay|is not a function|Cannot read/.test(raw)
        ? "The payment window couldn't open. Please try again — your order is saved, or choose Cash on Delivery."
        : raw || "Something went wrong";
      toast.error(msg, { duration: 7000 });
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
                  UPI · Cards · Cash on Delivery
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

              <div className={`grid gap-2 ${razorpayAvailable ? "grid-cols-2" : "grid-cols-1"}`}>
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
                      <span className="text-xs font-medium text-[#2C2416]">UPI / Card</span>
                      <span className="text-[9px] text-[#5C6B3A] bg-[#5C6B3A]/10 px-1 rounded">RECOMMENDED</span>
                    </div>
                    <p className="text-[10px] text-[#2C2416]/60 mt-1">UPI · cards · netbanking · wallets</p>
                  </button>
                )}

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

              {!razorpayAvailable && (
                <p className="text-[10px] text-[#B8553C] mt-2 leading-relaxed italic">
                  Online payments are temporarily unavailable — Cash on Delivery is
                  active. WhatsApp us if you need to pay online: +91 76739 03617.
                </p>
              )}
              {razorpayAvailable && paymentMethod === "online" && (
                <p className="text-[10px] text-[#2C2416]/50 mt-2 leading-relaxed italic">
                  Secure Razorpay checkout. On mobile, pick a UPI app and it opens
                  with the amount filled in; on desktop you can scan the UPI QR.
                  Cards, netbanking &amp; wallets work too. Payment is verified
                  instantly and your order confirms automatically.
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

          {/* Already-paid guard dialog (double-charge protection) */}
          {alreadyPaidOrder && (
            <div className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-[#2C2416]/60 backdrop-blur-sm">
              <div className="bg-[#F4ECD8] max-w-md w-full rounded-sm shadow-2xl border border-[#B8860B]/30 overflow-hidden">
                <div className="bg-[#1A3D2A] text-[#F4ECD8] px-5 py-4 flex items-center justify-between">
                  <span className="text-[11px] tracking-[0.3em] uppercase font-medium">
                    This order is already paid
                  </span>
                  <button
                    onClick={() => setAlreadyPaidOrder(null)}
                    className="text-[#F4ECD8]/60 hover:text-[#F4ECD8] p-1"
                    aria-label="Close"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <div className="p-6 space-y-4">
                  <p className="text-sm text-[#2C2416]/85 leading-relaxed">
                    You recently paid <strong>{formatPrice(alreadyPaidOrder.amount)}</strong> for
                    order <strong>{alreadyPaidOrder.orderId}</strong> with these exact items — so
                    we didn&apos;t open payment again. Nothing has been charged a second time.
                  </p>
                  <p className="text-sm text-[#2C2416]/70 leading-relaxed">
                    If you were trying to finish that payment, view the order below. If you
                    genuinely want another one, place a fresh order.
                  </p>
                </div>
                <div className="px-6 py-4 bg-[#FBF6E9] border-t border-[#2C2416]/8 flex flex-col sm:flex-row gap-2 justify-end">
                  <Button
                    onClick={() => {
                      const id = alreadyPaidOrder.orderId;
                      setAlreadyPaidOrder(null);
                      resetCheckout();
                      router.push(`/order-confirmation?id=${id}`);
                    }}
                    variant="outline"
                    className="bg-[#F4ECD8] border-[#2C2416]/15 text-[#2C2416] rounded-full px-4 text-[10px] tracking-[0.2em] uppercase"
                  >
                    View my order
                  </Button>
                  <Button
                    onClick={() => {
                      setAlreadyPaidOrder(null);
                      void handlePayment(true); // forceNew — a genuinely fresh order
                    }}
                    className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full px-4 text-[10px] tracking-[0.2em] uppercase"
                  >
                    Place a new order
                  </Button>
                </div>
              </div>
            </div>
          )}

          <div className="border-t border-[#2C2416]/10 px-5 py-4 bg-[#FBF6E9]">
            <Button
              onClick={() => void handlePayment()}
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
              ) : (
                <>
                  <Lock className="mr-2 h-4 w-4" />
                  Pay {formatPrice(total)} Securely
                </>
              )}
            </Button>
            <p className="text-[10px] text-center text-[#2C2416]/50 mt-2">
              {paymentMethod === "cod"
                ? "📦 Pay when delivered · 5-10 day delivery"
                : "🔒 Secure Razorpay checkout · instant confirmation · 5-10 day delivery"}
            </p>
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}
