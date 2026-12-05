"use client";

import { useState, useEffect, useRef } from "react";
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
import { Minus, Plus, ShoppingBag, Trash2, X, Loader2, Lock } from "lucide-react";
import { toast } from "sonner";

function formatPrice(paise: number) {
  return `₹${(paise / 100).toFixed(0)}`;
}

const SHIPPING_FREE_THRESHOLD = 79900; // ₹799
const SHIPPING_FEE = 5900; // ₹59 (mandatory shipping)
const COD_FEE = 3000; // ₹30 extra (only on COD)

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

  const [checkoutOpen, setCheckoutOpen] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [paymentMethod, setPaymentMethod] = useState<"online" | "cod" | "upi">("upi");
  const [showShippingInfo, setShowShippingInfo] = useState(false);
  const [showCodInfo, setShowCodInfo] = useState(false);
  const [otpStep, setOtpStep] = useState<"idle" | "sent" | "verified">("idle");
  const [otpCode, setOtpCode] = useState("");
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [preCreatedOrder, setPreCreatedOrder] = useState<any>(null);
  const [upiOrder, setUpiOrder] = useState<any>(null);
  const [otpResendTimer, setOtpResendTimer] = useState(0);
  const router = useRouter();
  const [form, setForm] = useState({
    customerName: "",
    customerEmail: "",
    customerPhone: "",
    shippingAddress: "",
    shippingCity: "",
    shippingPincode: "",
    shippingState: "",
  });

  const subtotal = getSubtotal();
  const isFreeShipping = subtotal >= SHIPPING_FREE_THRESHOLD || subtotal === 0;

  // ₹59 shipping (mandatory) — or FREE above ₹699
  const shipping = isFreeShipping ? 0 : SHIPPING_FEE;
  // +₹30 extra only if COD
  const codFee = paymentMethod === "cod" ? COD_FEE : 0;

  const total = subtotal + shipping + codFee;
  const totalItems = getTotalItems();
  const remainingForFree = SHIPPING_FREE_THRESHOLD - subtotal;

  // OTP resend timer (60 seconds)
  useEffect(() => {
    if (otpResendTimer > 0) {
      const timer = setTimeout(() => setOtpResendTimer(otpResendTimer - 1), 1000);
      return () => clearTimeout(timer);
    }
  }, [otpResendTimer]);

  // Reset OTP when email changes
  useEffect(() => {
    if (otpStep !== "idle" && form.customerEmail) {
      setOtpStep("idle");
      setOtpCode("");
      setPreCreatedOrder(null);
    }
     
  }, [form.customerEmail]);

  // Pre-create order when switching to online payment (if OTP verified)
  useEffect(() => {
    if (paymentMethod === "online" && otpStep === "verified" && !preCreatedOrder && form.customerName && form.customerEmail) {
      preCreateOrder();
    }
    if (paymentMethod === "cod" || paymentMethod === "upi") {
      setPreCreatedOrder(null);
    }
     
  }, [paymentMethod, otpStep]);

  async function sendOtp() {
    if (!form.customerEmail) {
      toast.error("Please enter your email first");
      return;
    }
    if (!form.customerName) {
      toast.error("Please enter your name first");
      return;
    }

    setOtpSending(true);
    try {
      const res = await fetch("/api/auth/send-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.customerEmail,
          name: form.customerName,
          phone: form.customerPhone || undefined,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Could not send OTP");
      }

      const data = await res.json().catch(() => ({}));
      setOtpStep("sent");
      setOtpResendTimer(60);
      if (data.smsSent) {
        toast.success("OTP sent to your email + phone 🍃");
      } else {
        toast.success("OTP sent to your email 🍃");
      }
    } catch (e: any) {
      toast.error(e.message || "Could not send OTP");
    } finally {
      setOtpSending(false);
    }
  }

  async function verifyOtp() {
    if (!otpCode || otpCode.length !== 6) {
      toast.error("Enter the 6-digit code");
      return;
    }

    setOtpVerifying(true);
    try {
      const res = await fetch("/api/auth/verify-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email: form.customerEmail,
          code: otpCode,
        }),
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || "Verification failed");
      }

      setOtpStep("verified");
      toast.success("Email verified! You can place your order now.");
      
      // Pre-create order in background (fixes mobile popup blocking)
      if (paymentMethod === "online") {
        preCreateOrder();
      }
    } catch (e: any) {
      toast.error(e.message || "Verification failed");
    } finally {
      setOtpVerifying(false);
    }
  }

  // Pre-create order (so checkout feels instant when customer taps Pay).
  // We NO LONGER pre-initialize the Razorpay instance — it caused stale
  // state issues on mobile. The instance is created fresh on Pay tap.
  async function preCreateOrder() {
    try {
      const res = await fetch("/api/checkout/create-order", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...form, items, paymentMethod }),
      });
      if (res.ok) {
        const data = await res.json();
        setPreCreatedOrder(data);
        console.log("✓ Order pre-created:", data.orderId);
      }
    } catch (e) {
      console.error("Pre-create order failed:", e);
    }
  }

  function startCheckout() {
    if (items.length === 0) {
      toast.error("Your cart is empty");
      return;
    }
    setCheckoutOpen(true);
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
    if (otpStep !== "verified") {
      toast.error("Please verify your email first (OTP)");
      return;
    }

    setProcessing(true);

    try {
      let orderData = preCreatedOrder;

      if (!orderData) {
        const createRes = await fetch("/api/checkout/create-order", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...form, items, paymentMethod }),
        });

        if (!createRes.ok) {
          let errMsg = "Failed to create order";
          try {
            const err = await createRes.json();
            errMsg = err.error || errMsg;
            if (err.message) errMsg += ` (${err.message})`;
          } catch (parseErr) {
            errMsg = "Server returned non-JSON response (status " + createRes.status + ")";
          }
          throw new Error(errMsg);
        }

        try {
          orderData = await createRes.json();
        } catch (parseErr) {
          throw new Error("Invalid response from server. Please try again.");
        }
      }

      // COD order
      if (orderData.cod) {
        const verifyRes = await fetch("/api/checkout/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: orderData.orderId,
            razorpayOrderId: null,
            razorpayPaymentId: null,
            razorpaySignature: null,
            paymentMethod: "cod",
          }),
        });

        if (verifyRes.ok) {
          toast.success("Order placed! Redirecting...");
          const orderId = orderData.orderId;
          clear();
          closeCart();
          setCheckoutOpen(false);
          setForm({ customerName: "", customerEmail: "", customerPhone: "", shippingAddress: "", shippingCity: "", shippingPincode: "", shippingState: "" });
          setOtpStep("idle");
          setOtpCode("");
          router.push(`/order-confirmation?id=${orderId}`);
        } else {
          toast.error("Could not confirm order. Please contact us.");
        }
        return;
      }

      // Manual UPI order — show the UPI payment screen, do NOT call Razorpay.
      // Customer pays externally (GPay/PhonePe/Paytm), then we mark order as
      // "pending confirmation" — founder confirms on receiving the money.
      if (orderData.upi) {
        const verifyRes = await fetch("/api/checkout/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: orderData.orderId,
            razorpayOrderId: null,
            razorpayPaymentId: null,
            razorpaySignature: null,
            paymentMethod: "upi",
          }),
        });

        if (verifyRes.ok) {
          setUpiOrder({
            orderId: orderData.orderId,
            upiId: orderData.upiId,
            upiPayee: orderData.upiPayee,
            amount: orderData.amount,
          });
          toast.success("Order placed! Pay via UPI to confirm.");
        } else {
          toast.error("Could not place order. Please try again.");
        }
        return;
      }

      // Demo mode
      if (orderData.demo) {
        const verifyRes = await fetch("/api/checkout/verify", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            orderId: orderData.orderId,
            razorpayOrderId: orderData.razorpayOrderId,
            razorpayPaymentId: `demo_pay_${Date.now()}`,
            razorpaySignature: "demo_signature",
            paymentMethod: "online",
          }),
        });

        if (verifyRes.ok) {
          toast.success("Order placed! Redirecting...");
          const orderId = orderData.orderId;
          clear();
          closeCart();
          setCheckoutOpen(false);
          setForm({ customerName: "", customerEmail: "", customerPhone: "", shippingAddress: "", shippingCity: "", shippingPincode: "", shippingState: "" });
          setOtpStep("idle");
          setOtpCode("");
          router.push(`/order-confirmation?id=${orderId}`);
        }
        return;
      }

      // REAL Razorpay — standard checkout modal.
      // We load the SDK fresh, create the instance fresh, and call .open().
      // This is Razorpay's officially supported flow and works on every
      // mobile browser (Chrome, Safari, in-app browsers).
      try {
        await loadRazorpayScript();
      } catch (e: any) {
        throw new Error(
          e.message ||
            "Could not load Razorpay. Please check your internet and try again."
        );
      }

      const rzp = new (window as any).Razorpay({
        key: orderData.key,
        amount: orderData.amount,
        currency: orderData.currency,
        name: "HAIR LAB.",
        description: "Handcrafted hair care ritual",
        image: "/hairlab-logo-green.png",
        order_id: orderData.razorpayOrderId,
        // IMPORTANT: do NOT pass `contact` or `email` in prefill.
        // Pre-filling contact/email triggers Razorpay's "Magic" / "QuickBuy"
        // saved-payment screen (the "VPN/QuickHome" error customers were
        // seeing for a month). With an empty prefill, Razorpay shows the
        // normal standard checkout where the customer types their own
        // UPI / card / netbanking details fresh.
        prefill: {},
        notes: {
          shipping_address: form.shippingAddress,
          shipping_city: form.shippingCity,
          shipping_pincode: form.shippingPincode,
          shipping_state: form.shippingState,
          order_id: orderData.orderId,
          customer_name: form.customerName,
          customer_email: form.customerEmail,
          customer_phone: form.customerPhone,
        },
        theme: { color: "#1A3D2A" },
        // No redirect / no callback_url — we use the in-page handler so the
        // customer never leaves the site. The modal closes itself.
        handler: async function (response: any) {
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

            if (verifyRes.ok) {
              toast.success("Payment successful! Redirecting...");
              const orderId = orderData.orderId;
              clear();
              closeCart();
              setCheckoutOpen(false);
              setForm({
                customerName: "",
                customerEmail: "",
                customerPhone: "",
                shippingAddress: "",
                shippingCity: "",
                shippingPincode: "",
                shippingState: "",
              });
              setOtpStep("idle");
              setOtpCode("");
              router.push(`/order-confirmation?id=${orderId}`);
            } else {
              toast.error(
                "Payment verification failed. Please contact us on WhatsApp."
              );
            }
          } catch (e) {
            toast.error("Verification error. Please contact us on WhatsApp.");
          }
        },
        modal: {
          ondismiss: function () {
            toast.info("Payment closed. Your cart is saved — try again anytime.");
            setProcessing(false);
          },
        },
      });

      rzp.on("payment.failed", function (resp: any) {
        const reason = resp?.error?.description || "Payment failed. Please retry.";
        toast.error(reason);
        setProcessing(false);
      });

      rzp.open();
      return;
    } catch (e: any) {
      console.error(e);
      toast.error(e.message || "Something went wrong");
    } finally {
      setProcessing(false);
    }
  }

  function loadRazorpayScript() {
    return new Promise<void>((resolve, reject) => {
      if ((window as any).Razorpay) {
        resolve();
        return;
      }
      const script = document.createElement("script");
      script.src = "https://checkout.razorpay.com/v1/checkout.js";
      script.async = true;
      script.onload = () => {
        if ((window as any).Razorpay) {
          resolve();
        } else {
          reject(new Error("Razorpay loaded but not available"));
        }
      };
      script.onerror = () => reject(new Error("Could not load Razorpay. Check your internet connection."));
      document.head.appendChild(script);
      
      // Timeout after 10 seconds
      setTimeout(() => {
        if (!(window as any).Razorpay) {
          reject(new Error("Razorpay script timed out. Please try again."));
        }
      }, 10000);
    });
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
                      { }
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
                  Secure checkout via Razorpay · UPI, Card, COD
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
                  placeholder="Sruwa K."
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
                    placeholder="7673903617"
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
                    placeholder="Bengaluru"
                  />
                </div>
                <div>
                  <Label htmlFor="shippingPincode" className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                    Pincode
                  </Label>
                  <Input
                    id="shippingPincode"
                    value={form.shippingPincode}
                    onChange={(e) => setForm({ ...form, shippingPincode: e.target.value })}
                    className="bg-[#FBF6E9] border-[#2C2416]/15 mt-1"
                    placeholder="560001"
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
                  placeholder="Karnataka"
                />
              </div>
            </div>

            {/* OTP Verification Section */}
            <div className="pt-2 border-t border-[#2C2416]/10">
              <div className="pt-3">
                <div className="flex items-center justify-between mb-3">
                  <Label className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70 flex items-center gap-2">
                    {otpStep === "verified" ? (
                      <span className="text-[#5C6B3A]">✓ Email verified</span>
                    ) : (
                      <>Verify email</>
                    )}
                  </Label>
                  {otpStep === "verified" && (
                    <span className="text-[10px] tracking-[0.15em] uppercase text-[#5C6B3A]">
                      You can place your order
                    </span>
                  )}
                </div>

                {otpStep === "idle" && (
                  <Button
                    type="button"
                    onClick={sendOtp}
                    disabled={otpSending || !form.customerEmail || !form.customerName}
                    variant="outline"
                    className="w-full bg-[#FBF6E9] border-[#2C2416]/20 text-[#2C2416] hover:bg-[#2C2416]/5 rounded-full py-4 text-[11px] tracking-[0.2em] uppercase disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    {otpSending ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Sending OTP...
                      </>
                    ) : (
                      <>
                        <Lock className="mr-2 h-4 w-4" />
                        Send OTP to email
                      </>
                    )}
                  </Button>
                )}

                {otpStep === "sent" && (
                  <div className="space-y-3">
                    <p className="text-[11px] text-[#2C2416]/60 leading-relaxed">
                      We sent a 6-digit code to <strong>{form.customerEmail}</strong>
                      {form.customerPhone ? <> and <strong>+91 {form.customerPhone}</strong></> : null}.
                      Check your inbox / SMS (and spam folder).
                    </p>
                    <div className="flex gap-2">
                      <Input
                        type="text"
                        inputMode="numeric"
                        autoComplete="one-time-code"
                        autoCapitalize="characters"
                        maxLength={6}
                        value={otpCode}
                        onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, ""))}
                        className="bg-[#FBF6E9] border-[#2C2416]/15 flex-1 text-center text-lg tracking-[0.4em] font-mono"
                        placeholder="000000"
                        autoFocus
                      />
                      <Button
                        type="button"
                        onClick={verifyOtp}
                        disabled={otpVerifying || otpCode.length !== 6}
                        className="bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8] rounded-full px-5 text-[11px] tracking-[0.15em] uppercase disabled:opacity-50"
                      >
                        {otpVerifying ? <Loader2 className="h-4 w-4 animate-spin" /> : "Verify"}
                      </Button>
                    </div>
                    <div className="flex items-center justify-between text-[10px]">
                      <button
                        type="button"
                        onClick={sendOtp}
                        disabled={otpResendTimer > 0 || otpSending}
                        className="text-[#B8553C] hover:text-[#8C3A24] underline underline-offset-2 disabled:opacity-40 disabled:no-underline"
                      >
                        {otpResendTimer > 0
                          ? `Resend in ${otpResendTimer}s`
                          : "Resend OTP"}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setOtpStep("idle");
                          setOtpCode("");
                        }}
                        className="text-[#2C2416]/50 hover:text-[#2C2416]"
                      >
                        Change email
                      </button>
                    </div>
                  </div>
                )}

                {otpStep === "verified" && (
                  <div className="bg-[#7A8450]/10 border border-[#7A8450]/30 rounded-sm p-3 flex items-center gap-2">
                    <span className="text-[#5C6B3A] text-sm">✓</span>
                    <p className="text-xs text-[#2C2416]/70">
                      Email verified. Proceed to payment below.
                    </p>
                  </div>
                )}
              </div>
            </div>

            {/* Payment Method Selection */}
            <div className="pt-2 border-t border-[#2C2416]/10">
              <div className="flex items-center justify-between mb-3 pt-2">
                <Label className="text-[11px] tracking-[0.2em] uppercase text-[#2C2416]/70">
                  Payment Method
                </Label>
              </div>

              <div className="grid grid-cols-3 gap-2">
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
                    <span className="text-[10px] text-[#5C6B3A]">
                      {isFreeShipping ? "FREE ship" : "₹59 ship"}
                    </span>
                  </div>
                  <p className="text-[10px] text-[#2C2416]/60 mt-1">GPay · PhonePe · Paytm</p>
                </button>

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
                    <span className="text-xs font-medium text-[#2C2416]">Card</span>
                    <span className="text-[10px] text-[#5C6B3A]">
                      {isFreeShipping ? "FREE ship" : "₹59 ship"}
                    </span>
                  </div>
                  <p className="text-[10px] text-[#2C2416]/60 mt-1">Via Razorpay</p>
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

              {paymentMethod === "upi" && (
                <p className="text-[10px] text-[#2C2416]/50 mt-2 leading-relaxed italic">
                  Pay directly to our UPI ID. No payment gateway — works every time. Send money, we ship same day.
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
                  <p className="font-[family-name:var(--font-playfair)] italic text-base text-[#7A8450] pt-2 border-t border-[#2C2416]/10">
                    Either way, we&apos;ll make sure your order reaches you safely. Made with intention.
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
                  <p className="font-[family-name:var(--font-playfair)] italic text-base text-[#7A8450] pt-2 border-t border-[#2C2416]/10">
                    Either way, we&apos;ll make sure your order reaches you safely. Made with intention.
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
              disabled={processing || otpStep !== "verified"}
              className={`w-full rounded-full py-6 text-[12px] tracking-[0.2em] uppercase transition-all ${
                otpStep === "verified"
                  ? "bg-[#1A3D2A] hover:bg-[#0F2A1C] text-[#F4ECD8]"
                  : "bg-[#2C2416]/20 text-[#2C2416]/40 cursor-not-allowed"
              }`}
            >
              {processing ? (
                <>
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  Processing...
                </>
              ) : otpStep !== "verified" ? (
                <>
                  <Lock className="mr-2 h-4 w-4" />
                  Verify email to continue
                </>
              ) : paymentMethod === "cod" ? (
                <>
                  <ShoppingBag className="mr-2 h-4 w-4" />
                  Place Order · {formatPrice(total)} COD
                </>
              ) : (
                <>
                  <Lock className="mr-2 h-4 w-4" />
                  Pay {formatPrice(total)} Online
                </>
              )}
            </Button>
            <p className="text-[10px] text-center text-[#2C2416]/50 mt-2">
              {otpStep !== "verified"
                ? "🔒 Verify your email first to place the order"
                : paymentMethod === "cod"
                ? "📦 Pay when delivered · 5-10 day delivery"
                : "🔒 256-bit encrypted · UPI · Cards · Net Banking"}
            </p>
          </div>
        </SheetContent>
      </Sheet>

      {/* UPI PAYMENT OVERLAY — shown after a UPI order is placed.
          Customer pays externally (GPay/PhonePe/Paytm) and we wait for
          founder confirmation. This is the fallback that bypasses
          Razorpay completely so orders NEVER fail. */}
      {upiOrder && (
        <div className="fixed inset-0 z-[200] bg-[#1A3D2A] flex flex-col items-center justify-center p-6 overflow-y-auto">
          <div className="bg-[#F4ECD8] rounded-lg max-w-md w-full p-6 sm:p-8 my-auto">
            <div className="text-center mb-5">
              <div className="inline-flex items-center gap-2 text-[#5C6B3A] mb-2">
                <span className="text-[10px] tracking-[0.3em] uppercase">Order Placed</span>
              </div>
              <h2 className="font-[family-name:var(--font-playfair)] text-2xl text-[#1A3D2A] mb-1">
                Pay via UPI to confirm
              </h2>
              <p className="text-[11px] text-[#2C2416]/60">
                Order #{upiOrder.orderId.split("_").pop()}
              </p>
            </div>

            <div className="bg-white rounded-md p-4 mb-4 border border-[#1A3D2A]/10">
              <p className="text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/50 mb-1">
                Amount to pay
              </p>
              <p className="font-[family-name:var(--font-playfair)] text-3xl text-[#1A3D2A]">
                ₹{Math.round(upiOrder.amount / 100).toLocaleString("en-IN")}
              </p>
            </div>

            <div className="bg-white rounded-md p-4 mb-4 border border-[#1A3D2A]/10">
              <p className="text-[10px] tracking-[0.2em] uppercase text-[#2C2416]/50 mb-1">
                Our UPI ID
              </p>
              <div className="flex items-center justify-between gap-2">
                <p className="font-mono text-base text-[#1A3D2A] font-semibold break-all">
                  {upiOrder.upiId}
                </p>
                <button
                  type="button"
                  onClick={() => {
                    if (navigator.clipboard) {
                      navigator.clipboard.writeText(upiOrder.upiId);
                      toast.success("UPI ID copied!");
                    }
                  }}
                  className="flex-shrink-0 px-3 py-1.5 text-[10px] tracking-[0.15em] uppercase bg-[#1A3D2A] text-[#F4ECD8] rounded-sm hover:bg-[#2C2416] transition-colors"
                >
                  Copy
                </button>
              </div>
              <p className="text-[10px] text-[#2C2416]/50 mt-1">
                {upiOrder.upiPayee}
              </p>
            </div>

            {/* UPI deep-link button — opens GPay/PhonePe/Paytm with amount + payee pre-filled */}
            <a
              href={`upi://pay?pa=${encodeURIComponent(upiOrder.upiId)}&pn=${encodeURIComponent(upiOrder.upiPayee)}&am=${Math.round(upiOrder.amount / 100)}&cu=INR&tn=${encodeURIComponent("HAIR LAB Order " + upiOrder.orderId.split("_").pop())}`}
              className="block w-full text-center bg-[#1A3D2A] text-[#F4ECD8] py-3.5 rounded-sm text-xs tracking-[0.2em] uppercase mb-2 hover:bg-[#2C2416] transition-colors"
            >
              Open UPI App & Pay
            </a>

            <button
              type="button"
              onClick={() => {
                const orderId = upiOrder.orderId;
                setUpiOrder(null);
                clear();
                closeCart();
                setCheckoutOpen(false);
                setForm({ customerName: "", customerEmail: "", customerPhone: "", shippingAddress: "", shippingCity: "", shippingPincode: "", shippingState: "" });
                setOtpStep("idle");
                setOtpCode("");
                setPaymentMethod("upi");
                router.push(`/order-confirmation?id=${orderId}`);
              }}
              className="block w-full text-center border border-[#1A3D2A]/30 text-[#1A3D2A] py-3 rounded-sm text-[11px] tracking-[0.2em] uppercase hover:bg-[#1A3D2A]/5 transition-colors"
            >
              I&apos;ve Paid — View Order
            </button>

            <p className="text-[10px] text-[#2C2416]/50 mt-4 leading-relaxed text-center">
              After paying, we&apos;ll confirm your payment and ship same day. For help, WhatsApp <strong>+91 76739 03617</strong>.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
