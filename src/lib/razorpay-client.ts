"use client";

// ─────────────────────────────────────────────────────────────────
// RAZORPAY CHECKUP — robust client-side loader for checkout.js.
//
// WHY THIS EXISTS (reproduced live, 2026-12-29):
// The layout loads checkout.js with `async`. On slow mobile networks
// (or when a DNS filter / ad blocker silently drops
// checkout.razorpay.com) the customer can reach "Pay Now" BEFORE the
// script has loaded. The old code called window.Razorpay(...) anyway
// and the customer saw a raw, cryptic error:
//
//     "window.Razorpay is not a function"
//
// …then nothing happened — exactly the "shows a message and returns
// me to the same page" complaint. This loader makes that impossible:
// it waits for the script (the layout tag if it is still in flight,
// otherwise a fresh injection), retries once, and resolves FALSE only
// when the gateway truly cannot be loaded — in which case the caller
// shows a human message with a COD fallback instead of a TypeError.
// ─────────────────────────────────────────────────────────────────

const RZP_SRC = "https://checkout.razorpay.com/v1/checkout.js";
const WAIT_MS = 12000; // hard ceiling for one load attempt
const POLL_MS = 150;

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => {
      open: () => void;
      on?: (event: string, handler: (resp: unknown) => void) => void;
    };
  }
}

let inflight: Promise<boolean> | null = null;

function attemptLoad(): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    if (typeof window === "undefined") return resolve(false);
    if (window.Razorpay) return resolve(true);

    let settled = false;
    const finish = (ok: boolean) => {
      if (settled) return;
      settled = true;
      clearInterval(poll);
      resolve(ok);
    };

    // Watch for the global to appear (covers: layout tag still
    // downloading, cached script, fresh injection below).
    const started = Date.now();
    const poll = setInterval(() => {
      if (window.Razorpay) finish(true);
      else if (Date.now() - started > WAIT_MS) finish(false);
    }, POLL_MS);

    const existing = document.querySelector<HTMLScriptElement>(
      `script[src^="${RZP_SRC}"]`
    );
    if (existing) {
      // The layout's async tag. If it fires load/error we know the
      // outcome; the poll above catches the already-loaded case.
      existing.addEventListener("load", () => {
        // Give the script a beat to define window.Razorpay.
        setTimeout(() => finish(Boolean(window.Razorpay)), 250);
      }, { once: true });
      existing.addEventListener("error", () => {
        // The original tag failed (network filter / block). Try ONE
        // fresh injection — some filters only break the first load.
        void injectFresh();
      }, { once: true });
      if (existing.dataset.hlLoadRetried === "1") {
        // A previous attempt already waited on this tag and it never
        // delivered — don't make the customer wait again: inject a
        // fresh script right now (covers recovered connections).
        void injectFresh();
      } else {
        existing.dataset.hlLoadRetried = "1";
        // Tag present but possibly stuck (DNS blackhole): also inject
        // fresh after a grace period, unless the poll resolved.
        setTimeout(() => {
          if (!settled && !window.Razorpay) void injectFresh();
        }, 6000);
      }
    } else {
      void injectFresh();
    }

    function injectFresh() {
      // A fresh tag from an earlier attempt that never delivered is
      // dead weight — remove it so this attempt can inject a new one
      // (e.g. the network recovered between taps).
      if (!window.Razorpay) {
        document
          .querySelectorAll<HTMLScriptElement>('script[data-hl-rzp="1"]')
          .forEach((el) => el.remove());
      }
      const s = document.createElement("script");
      s.src = RZP_SRC;
      s.async = true;
      s.dataset.hlRzp = "1";
      s.addEventListener("load", () => {
        setTimeout(() => finish(Boolean(window.Razorpay)), 250);
      }, { once: true });
      s.addEventListener("error", () => finish(false), { once: true });
      document.body.appendChild(s);
    }
  });
}

/**
 * Resolves true when window.Razorpay is ready to use. Safe to call
 * repeatedly — concurrent callers share one in-flight attempt. On
 * failure the promise resolves false (never rejects) and the next
 * call starts a fresh attempt.
 */
export function ensureRazorpay(): Promise<boolean> {
  if (typeof window !== "undefined" && window.Razorpay) {
    return Promise.resolve(true);
  }
  if (!inflight) {
    inflight = attemptLoad().then((ok) => {
      if (!ok) inflight = null; // allow a retry on the next tap
      return ok;
    });
  }
  return inflight;
}
