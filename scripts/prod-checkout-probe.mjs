// Production checkout probe — reproduces the customer journey against
// https://www.hairlab.one with real network logging. NO real charge:
// we stop at (and inspect) the Razorpay modal; failure/cancel paths only.
//
// Usage: node scripts/prod-checkout-probe.mjs [mobile|desktop]
import { chromium } from "playwright";
import fs from "fs";

const MODE = process.argv[2] === "desktop" ? "desktop" : "mobile";
const OUT = `/tmp/probe-${MODE}.json`;
const log = [];
const t0 = Date.now();
const mark = (msg, extra = "") => {
  const line = `[${((Date.now() - t0) / 1000).toFixed(1)}s] ${msg} ${extra}`;
  console.log(line);
  log.push(line);
};

const browser = await chromium.launch({
  headless: true,
  args: ["--no-sandbox", "--disable-dev-shm-usage"],
});

const ctx = await browser.newContext(
  MODE === "mobile"
    ? {
        // Android Chrome-ish
        userAgent:
          "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
        deviceScaleFactor: 2,
      }
    : {
        userAgent:
          "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
        viewport: { width: 1440, height: 900 },
      }
);

const page = await ctx.newPage();
// Never show the intro curtain — pre-seed the sessionStorage flag
// BEFORE any page script runs (it shows once per tab session).
await page.addInitScript(() => {
  try {
    sessionStorage.setItem("hairlab_intro_seen", "true");
  } catch {}
});

// Collect console + errors + network timing for the APIs we care about.
const consoleMsgs = [];
page.on("console", (m) => consoleMsgs.push(`${m.type()}: ${m.text().slice(0, 300)}`));
page.on("pageerror", (e) => consoleMsgs.push(`PAGEERROR: ${String(e).slice(0, 300)}`));

const apiLog = [];
page.on("response", async (res) => {
  const url = res.url();
  if (
    url.includes("/api/") ||
    url.includes("razorpay.com") ||
    url.includes("hairlab.one/api")
  ) {
    let body = "";
    try {
      if (url.includes("hairlab.one/api")) body = (await res.text()).slice(0, 700);
    } catch {}
    apiLog.push({
      t: ((Date.now() - t0) / 1000).toFixed(1),
      status: res.status(),
      url: url.slice(0, 160),
      body,
    });
  }
});

const rqLog = [];
page.on("request", (r) => {
  const u = r.url();
  if (u.includes("razorpay.com") || u.includes("hairlab.one/api")) {
    rqLog.push({ t: ((Date.now() - t0) / 1000).toFixed(1), url: u.slice(0, 160) });
  }
});

try {
  mark(`Opening product page (mode=${MODE})…`);
  await page.goto("https://www.hairlab.one/product/mane", {
    waitUntil: "domcontentloaded",
    timeout: 45000,
  });

  // Skip intro animation if present.
  for (const label of ["SKIP", "Skip"]) {
    const skip = page.getByRole("button", { name: label, exact: false });
    if ((await skip.count()) > 0) {
      await skip.first().click().catch(() => {});
      mark("Intro skipped");
      break;
    }
  }

  await page.waitForTimeout(4000);
  // Dismiss any lingering intro overlay.
  await page.evaluate(() => {
    document.querySelectorAll("[data-state='open']").forEach(() => {});
  }).catch(() => {});

  // Add to cart via BUY NOW — opens the checkout sheet directly
  // (directCheckout flag), which is exactly the Product→Checkout journey.
  // Click via DOM dispatch — immune to intro-curtain overlays.
  let added = false;
  for (let i = 0; i < 20 && !added; i++) {
    added = await page.evaluate(() => {
      // BUY NOW specifically — ADD TO CART does not open checkout.
      const btn = Array.from(document.querySelectorAll("button")).find((b) =>
        /BUY NOW/i.test(b.innerText || "")
      );
      if (btn && !btn.disabled) {
        btn.click();
        return true;
      }
      return false;
    });
    if (!added) await page.waitForTimeout(700);
  }
  mark(added ? "Clicked BUY NOW" : "BUY NOW never became clickable");
  await page.waitForTimeout(3500);
  await page.screenshot({ path: `/tmp/probe-${MODE}-afterbuy.png` });

  // The checkout sheet should now be open — wait for its first input.
  try {
    await page.locator("#customerName").waitFor({ state: "visible", timeout: 20000 });
    mark("Checkout sheet open (form visible)");
  } catch {
    mark("Checkout form never appeared");
  }

  // Proceed to checkout (only if the checkout sheet didn't auto-open).

  // Fill the delivery form (inputs by placeholder/label heuristics).
  const fill = async (sel, val) => {
    const el = page.locator(sel).first();
    if ((await el.count()) > 0) {
      await el.fill(val);
      return true;
    }
    return false;
  };

  const stamp = Date.now().toString().slice(-6);
  const fields = [
    ["#customerName", `Probe ${stamp}`],
    ["#customerEmail", `probe${stamp}@hairlab-test.example`],
    ["#customerPhone", "9876543210"],
    ["#shippingAddress", "12 Probe Lane"],
    ["#shippingCity", "Hyderabad"],
    ["#shippingPincode", "500029"],
    ["#shippingState", "Telangana"],
  ];
  const filled = [];
  for (const [sel, val] of fields) filled.push(await fill(sel, val));
  mark("Form filled", JSON.stringify(filled));

  await page.screenshot({ path: `/tmp/probe-${MODE}-form.png` });

  // Ensure "online" (Razorpay) is the selected method — it's default.
  const payNow = page.getByRole("button", { name: /PAY .* SECURELY|^PAY ₹/i }).first();
  await payNow.waitFor({ state: "visible", timeout: 15000 });

  // Repeated taps test: hit Pay Now twice quickly (double-tap guard).
  mark("Tapping PAY …SECURELY (double-tap)…");
  await page.evaluate(() => {
    const btn = Array.from(document.querySelectorAll("button")).find((b) =>
      /PAY\s+₹?\d+\s+SECURELY/i.test((b.innerText || "").replace(/\s+/g, " "))
    );
    if (btn) {
      btn.click();
      btn.click(); // second immediate tap — re-entrancy guard should eat it
    }
  });

  // Watch for the Razorpay modal up to 40s.
  // NOTE: .razorpay-container is position:fixed → offsetParent is null,
  // so use bounding-rect size instead.
  let modalSeen = false;
  const modalDeadline = Date.now() + 40000;
  while (Date.now() < modalDeadline) {
    modalSeen = await page
      .evaluate(() => {
        const c = document.querySelector(".razorpay-container");
        if (c) {
          const r = c.getBoundingClientRect();
          if (r.width > 50 && r.height > 50) return true;
        }
        const f = Array.from(document.querySelectorAll("iframe")).find((fr) =>
          (fr.src || "").includes("checkout.razorpay.com")
        );
        if (f) {
          const r = f.getBoundingClientRect();
          if (r.width > 50 && r.height > 50) return true;
        }
        return false;
      })
      .catch(() => false);
    if (modalSeen) break;
    await page.waitForTimeout(500);
  }
  mark(modalSeen ? "RAZORPAY MODAL OPENED" : "NO MODAL within 40s");
  await page.screenshot({ path: `/tmp/probe-${MODE}-modal.png` });

  // If the modal opened: screenshot its content, then CANCEL (no charge).
  if (modalSeen) {
    await page.waitForTimeout(4000);
    await page.screenshot({ path: `/tmp/probe-${MODE}-modal2.png` });
    // Cross-origin frames are readable via CDP — dump what the Razorpay
    // modal ACTUALLY shows the customer (error banners included).
    const framesText = [];
    for (const fr of page.frames()) {
      try {
        const t = await fr.evaluate(() => document.body?.innerText?.slice(0, 400) || "");
        if (t.trim()) framesText.push(t.replace(/\n+/g, " | "));
      } catch {}
    }
    mark("MODAL FRAMES TEXT", JSON.stringify(framesText).slice(0, 900));
    // Try to close it.
    try {
      const close = page.locator("iframe[src*='razorpay']").first();
      const frame = page.frames().find((f) => f.url().includes("razorpay"));
      if (frame) {
        const btn = frame.locator("[id*='close'], .merchant-back-button, button:has-text('Close')").first();
        if ((await btn.count()) > 0) await btn.click({ timeout: 3000 });
      }
      mark("Attempted modal close");
    } catch (e) {
      mark("Close attempt failed", String(e).slice(0, 120));
    }
    await page.waitForTimeout(2000);
    await page.screenshot({ path: `/tmp/probe-${MODE}-afterclose.png` });
  }

  // Check for toasts / error messages on the page.
  const bodyText = await page.evaluate(() => document.body.innerText.slice(0, 2000));
  mark("Body text after", bodyText.slice(0, 500).replace(/\n/g, " | "));
  await page.screenshot({ path: `/tmp/probe-${MODE}-final.png` });
} catch (e) {
  mark("FATAL", String(e).slice(0, 400));
  await page.screenshot({ path: `/tmp/probe-${MODE}-fatal.png` }).catch(() => {});
}

fs.writeFileSync(
  OUT,
  JSON.stringify({ mode: MODE, log, apiLog, rqLog, consoleMsgs: consoleMsgs.slice(0, 60) }, null, 2)
);
console.log(`\n=== API CALLS (${apiLog.length}) ===`);
for (const a of apiLog) console.log(`${a.t}s ${a.status} ${a.url}\n   → ${a.body.slice(0, 220)}`);
console.log(`\n=== CONSOLE (last 20) ===`);
for (const c of consoleMsgs.slice(-20)) console.log(c);
await browser.close();
