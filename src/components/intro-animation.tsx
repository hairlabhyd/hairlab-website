"use client";

import { useEffect, useState, useRef } from "react";
import Link from "next/link";
import { ShoppingBag, X } from "lucide-react";

const STORAGE_KEY = "hairlab_intro_seen";

export function IntroAnimation() {
  const [show, setShow] = useState(false);
  const [fadeOut, setFadeOut] = useState(false);
  const startedRef = useRef(false);

  useEffect(() => {
    try {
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
      `}</style>
    </div>
  );
}
