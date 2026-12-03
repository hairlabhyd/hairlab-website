"use client";

import { useEffect, useState, useRef } from "react";
import { ShoppingBag, X } from "lucide-react";

const STORAGE_KEY = "hairlab_intro_seen";

/**
 * HAIR LAB. curtain intro.
 * Two variants, switchable via ?curtain=a or ?curtain=b on the URL:
 *   - "a" (default): Oil drop falling + ripple
 *   - "b":           Slowly rotating Mane bottle (3D transform)
 *
 * The toggle only changes the central visual; the logo, tagline,
 * Click-to-Shop button and skip button stay identical so the user
 * can compare the *feel* of each variant cleanly.
 */
export function IntroAnimation() {
  const [show, setShow] = useState(false);
  const [fadeOut, setFadeOut] = useState(false);
  const [variant, setVariant] = useState<"a" | "b">("a");
  const startedRef = useRef(false);

  useEffect(() => {
    try {
      // Allow preview override via URL — does NOT replay the curtain
      // for returning customers, it just picks which visual to show
      // IF the curtain is still going to show.
      const params = new URLSearchParams(window.location.search);
      const c = params.get("curtain");
      if (c === "b") setVariant("b");
      else setVariant("a");

      const seen = sessionStorage.getItem(STORAGE_KEY);
      if (!seen) {
        // eslint-disable-next-line react-hooks/set-state-in-effect
        setShow(true);
        sessionStorage.setItem(STORAGE_KEY, "true");
      }
    } catch {}
  }, []);

  function enter() {
    if (startedRef.current) return;
    startedRef.current = true;
    setFadeOut(true);
    setTimeout(() => setShow(false), 700);
  }

  if (!show) return null;

  return (
    <div
      className={`fixed inset-0 z-[100] bg-[#1A3D2A] flex flex-col items-center justify-center transition-all duration-700 ${
        fadeOut ? "opacity-0 pointer-events-none -translate-y-full" : "opacity-100"
      }`}
    >
      {/* Subtle radial gradient */}
      <div
        className="absolute inset-0 opacity-20"
        style={{
          background:
            "radial-gradient(circle at 50% 30%, rgba(184, 134, 11, 0.3) 0%, transparent 60%)",
        }}
      />

      {/* ===== VARIANT A: Oil drop + ripple ===== */}
      {variant === "a" && (
        <div className="absolute inset-0 z-10 pointer-events-none overflow-hidden">
          {/* Falling oil drop — repeats every 4s */}
          <div
            className="absolute left-1/2 -translate-x-1/2"
            style={{
              top: "18%",
              width: "10px",
              height: "16px",
              background:
                "radial-gradient(ellipse at 50% 30%, #F5D77A 0%, #B8860B 70%, #8C6708 100%)",
              borderRadius: "50% 50% 50% 50% / 60% 60% 40% 40%",
              boxShadow: "0 0 12px rgba(184, 134, 11, 0.6)",
              animation: "oilDropFall 4s ease-in 1s infinite",
            }}
          />
          {/* Ripple at the bottom where the drop "lands" */}
          <div
            className="absolute left-1/2 -translate-x-1/2"
            style={{
              bottom: "26%",
              width: "14px",
              height: "14px",
              border: "1.5px solid rgba(184, 134, 11, 0.7)",
              borderRadius: "50%",
              animation: "oilRipple 4s ease-out 1.6s infinite",
            }}
          />
          <div
            className="absolute left-1/2 -translate-x-1/2"
            style={{
              bottom: "26%",
              width: "14px",
              height: "14px",
              border: "1.5px solid rgba(184, 134, 11, 0.5)",
              borderRadius: "50%",
              animation: "oilRipple 4s ease-out 1.9s infinite",
            }}
          />
          <div
            className="absolute left-1/2 -translate-x-1/2"
            style={{
              bottom: "26%",
              width: "14px",
              height: "14px",
              border: "1.5px solid rgba(184, 134, 11, 0.3)",
              borderRadius: "50%",
              animation: "oilRipple 4s ease-out 2.2s infinite",
            }}
          />
          {/* Soft gold glow where the drop lands */}
          <div
            className="absolute left-1/2 -translate-x-1/2"
            style={{
              bottom: "24%",
              width: "120px",
              height: "40px",
              background:
                "radial-gradient(ellipse at center, rgba(184, 134, 11, 0.25) 0%, transparent 70%)",
              filter: "blur(8px)",
              animation: "glowPulse 4s ease-in-out 1.6s infinite",
            }}
          />
        </div>
      )}

      {/* ===== VARIANT B: Rotating Mane bottle ===== */}
      {variant === "b" && (
        <div className="absolute inset-0 z-10 pointer-events-none overflow-hidden flex items-center justify-center">
          {/* Soft gold halo behind the bottle */}
          <div
            className="absolute"
            style={{
              top: "32%",
              width: "200px",
              height: "200px",
              background:
                "radial-gradient(circle at center, rgba(184, 134, 11, 0.18) 0%, transparent 65%)",
              filter: "blur(20px)",
            }}
          />
          {/* The bottle — slow 3D rotate */}
          <div
            className="absolute"
            style={{
              top: "30%",
              perspective: "800px",
            }}
          >
            <div
              style={{
                width: "90px",
                height: "240px",
                animation: "bottleRotate 12s linear infinite",
                transformStyle: "preserve-3d",
              }}
            >
              <img
                src="/products/mane-cutout.png"
                alt="Mane — handcrafted hair oil"
                className="w-full h-full object-contain"
                style={{
                  filter: "drop-shadow(0 8px 24px rgba(0,0,0,0.45))",
                }}
              />
            </div>
          </div>
          {/* Soft reflection underneath */}
          <div
            className="absolute"
            style={{
              top: "calc(30% + 240px)",
              width: "120px",
              height: "30px",
              background:
                "radial-gradient(ellipse at center, rgba(184, 134, 11, 0.2) 0%, transparent 70%)",
              filter: "blur(6px)",
            }}
          />
        </div>
      )}

      {/* Logo at center (top portion) */}
      <div
        className={`relative z-20 flex flex-col items-center transition-all duration-700 ${
          fadeOut ? "scale-110 opacity-0" : "scale-100 opacity-100"
        }`}
        style={{ animation: "hairlabFadeIn 0.8s ease-out forwards" }}
      >
        <div className="h-20 sm:h-24 mb-6">
          <img
            src="/hairlab-logo-green.png"
            alt="HAIR LAB."
            className="h-full w-auto object-contain"
          />
        </div>

        <p
          className="font-[family-name:var(--font-playfair)] italic text-base sm:text-lg text-[#B8860B] tracking-[0.2em] uppercase"
          style={{ animation: "hairlabSlideUp 0.8s ease-out 0.4s both" }}
        >
          Ancient Luxury, Handcrafted
        </p>
      </div>

      {/* Click to shop button (center-bottom) */}
      <button
        onClick={enter}
        className="absolute bottom-8 left-1/2 -translate-x-1/2 z-30 inline-flex items-center gap-2 bg-[#F4ECD8] text-[#1A3D2A] px-6 py-3 rounded-full text-[11px] tracking-[0.2em] uppercase shadow-xl hover:bg-white transition-colors"
        style={{ animation: "fadeInUp 0.8s ease-out 2s both" }}
      >
        <ShoppingBag className="h-4 w-4" />
        Click to Shop
      </button>

      {/* Skip */}
      <button
        onClick={enter}
        className="absolute top-6 right-6 z-30 text-[#F4ECD8]/30 hover:text-[#F4ECD8] text-[10px] tracking-[0.2em] uppercase flex items-center gap-1"
        style={{ animation: "fadeIn 0.5s ease-out 1s both" }}
      >
        Skip
        <X className="h-3 w-3" />
      </button>

      {/* Preview toggle — only shown when ?curtain= preview is active.
          Lets the founder A/B compare variants on the live site. */}
      <div
        className="absolute top-6 left-6 z-30 flex items-center gap-2"
        style={{ animation: "fadeIn 0.5s ease-out 0.5s both" }}
      >
        <span className="text-[9px] tracking-[0.2em] uppercase text-[#F4ECD8]/40">
          Curtain
        </span>
        <a
          href="?curtain=a"
          className={`px-2.5 py-1 rounded-full text-[10px] tracking-[0.15em] uppercase transition-colors ${
            variant === "a"
              ? "bg-[#F4ECD8] text-[#1A3D2A]"
              : "bg-[#F4ECD8]/10 text-[#F4ECD8]/60 hover:text-[#F4ECD8]"
          }`}
        >
          A · Oil Drop
        </a>
        <a
          href="?curtain=b"
          className={`px-2.5 py-1 rounded-full text-[10px] tracking-[0.15em] uppercase transition-colors ${
            variant === "b"
              ? "bg-[#F4ECD8] text-[#1A3D2A]"
              : "bg-[#F4ECD8]/10 text-[#F4ECD8]/60 hover:text-[#F4ECD8]"
          }`}
        >
          B · Bottle
        </a>
      </div>

      <style>{`
        @keyframes hairlabFadeIn {
          from { opacity: 0; transform: translateY(20px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes hairlabSlideUp {
          from { opacity: 0; transform: translateY(15px); }
          to { opacity: 1; transform: translateY(0); }
        }
        @keyframes fadeInUp {
          from { opacity: 0; transform: translate(-50%, 20px); }
          to { opacity: 1; transform: translate(-50%, 0); }
        }
        @keyframes fadeIn {
          from { opacity: 0; }
          to { opacity: 1; }
        }

        /* Variant A — oil drop + ripple */
        @keyframes oilDropFall {
          0%   { top: 18%; opacity: 0; transform: translate(-50%, 0) scale(0.6); }
          15%  { opacity: 1; transform: translate(-50%, 0) scale(1); }
          60%  { top: 70%; opacity: 1; transform: translate(-50%, 20px) scale(1.1, 0.9); }
          70%  { top: 72%; opacity: 0; transform: translate(-50%, 24px) scale(1.6, 0.4); }
          100% { top: 72%; opacity: 0; transform: translate(-50%, 24px) scale(1.6, 0.4); }
        }
        @keyframes oilRipple {
          0%   { transform: translate(-50%, 0) scale(0.4); opacity: 0.9; }
          80%  { opacity: 0.2; }
          100% { transform: translate(-50%, 0) scale(7); opacity: 0; }
        }
        @keyframes glowPulse {
          0%, 100% { opacity: 0.4; transform: translate(-50%, 0) scale(1); }
          50%      { opacity: 1;   transform: translate(-50%, 0) scale(1.15); }
        }

        /* Variant B — rotating bottle */
        @keyframes bottleRotate {
          0%   { transform: rotateY(0deg); }
          100% { transform: rotateY(360deg); }
        }
      `}</style>
    </div>
  );
}
