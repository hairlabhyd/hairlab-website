// Final live verification suite — desktop + mobile + cancel + refresh + slow net.
import { chromium } from "playwright";
import fs from "fs";

const log = [];
const mark = (m, x = "") => { const l = `[${m}] ${x}`; console.log(l); log.push(l); };

async function runFlow(label, ctxOpts, opts = {}) {
  const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
  const ctx = await browser.newContext(ctxOpts);
  if (opts.slow) {
    // Slow 3G-ish throttling via CDP.
    const cdp = await ctx.newCDPSession(await ctx.newPage().then(p => p).catch(() => null)).catch(() => null);
    // simpler: apply to the page session below
  }
  const page = await ctx.newPage();
  const api = [];
  page.on("response", async (r) => {
    if (r.url().includes("hairlab.one/api")) {
      let body = "";
      try { body = (await r.text()).slice(0, 200); } catch {}
      api.push(`${r.status()} ${r.url().replace("https://www.hairlab.one", "")} ${body}`);
    }
  });
  try {
    await page.addInitScript(() => { try { sessionStorage.setItem("hairlab_intro_seen", "true"); } catch {} });
    if (opts.slow) {
      const cdp = await page.context().newCDPSession(page);
      await cdp.send("Network.enable");
      await cdp.send("Network.emulateNetworkConditions", {
        offline: false, latency: 400, downloadThroughput: (400 * 1024) / 8, uploadThroughput: (400 * 1024) / 8,
      });
    }
    await page.goto("https://www.hairlab.one/product/mane", { waitUntil: "domcontentloaded", timeout: 60000 });
    await page.waitForTimeout(opts.slow ? 8000 : 4000);

    // BUY NOW → checkout sheet
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll("button")).find((x) => /BUY NOW/i.test(x.innerText || ""));
      if (b) b.click();
    });
    await page.locator("#customerName").waitFor({ state: "visible", timeout: 25000 });
    const fields = [["#customerName", "E2E Final"], ["#customerEmail", "e2e-final@hairlab.one"], ["#customerPhone", "9876500001"], ["#shippingAddress", "10 Final Ave"], ["#shippingCity", "Hyderabad"], ["#shippingPincode", "500029"], ["#shippingState", "Telangana"]];
    for (const [s, v] of fields) await page.locator(s).fill(v);
    mark(label, "form filled");

    // Pay (single tap)
    await page.evaluate(() => {
      const b = Array.from(document.querySelectorAll("button")).find((x) => /PAY\s+₹?\d+\s+SECURELY/i.test((x.innerText || "").replace(/\s+/g, " ")));
      if (b) b.click();
    });

    // Wait for the modal
    let modalSeen = false;
    for (let i = 0; i < 50 && !modalSeen; i++) {
      modalSeen = await page.evaluate(() => {
        const c = document.querySelector(".razorpay-container");
        if (c) { const r = c.getBoundingClientRect(); if (r.width > 50 && r.height > 50) return true; }
        return false;
      }).catch(() => false);
      if (!modalSeen) await page.waitForTimeout(500);
    }
    mark(label, modalSeen ? "MODAL OPENED" : "NO MODAL");

    if (modalSeen) {
      await page.waitForTimeout(2500);
      if (opts.cancel) {
        // Cancel via Escape (Razorpay supports Esc / close btn)
        await page.keyboard.press("Escape").catch(() => {});
        await page.waitForTimeout(1500);
        // try the close button inside the iframe
        const frame = page.frames().find((f) => f.url().includes("checkout.razorpay.com"));
        if (frame) {
          const close = frame.locator("#modal-close, .merchant-back-button, [id*='close']").first();
          if (await close.count()) await close.click({ timeout: 3000 }).catch(() => {});
        }
        await page.waitForTimeout(2000);
        const modalGone = await page.evaluate(() => {
          const c = document.querySelector(".razorpay-container");
          return !c;
        }).catch(() => true);
        const checkoutStillOpen = await page.locator("#customerName").isVisible().catch(() => false);
        const cartPreserved = await page.evaluate(() => {
          const t = document.body.innerText;
          return t.includes("Mane") && (t.includes("Checkout") || t.includes("₹"));
        }).catch(() => false);
        mark(label, `CANCEL: modal gone=${modalGone} checkout open=${checkoutStillOpen} cart/name preserved=${cartPreserved}`);
      }
      if (opts.refresh) {
        // Reload mid-checkout — the recovery banner should appear.
        await page.reload({ waitUntil: "domcontentloaded", timeout: 60000 });
        await page.waitForTimeout(6000);
        const banner = await page.evaluate(() => document.body.innerText.slice(0, 600));
        const hasBanner = /is saved — payment/i.test(banner) || /Complete payment/i.test(banner);
        mark(label, `REFRESH: recovery banner=${hasBanner}`);
      }
    }
  } catch (e) {
    mark(label, "FATAL " + String(e).slice(0, 200));
  }
  fs.writeFileSync(`/tmp/final-${label.replace(/\W+/g, "-")}.json`, JSON.stringify({ log: api }, null, 2));
  await browser.close();
  return api;
}

const desktop = await runFlow("desktop", {
  userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  viewport: { width: 1440, height: 900 },
}, { cancel: true });
console.log("\ndesktop API calls:");
desktop.filter((a) => a.includes("create-order") || a.includes("orders/")).forEach((a) => console.log("  " + a.slice(0, 180)));

const mobileCancel = await runFlow("mobile-cancel", {
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
}, { cancel: true });
console.log("\nmobile-cancel API calls:");
mobileCancel.filter((a) => a.includes("create-order")).forEach((a) => console.log("  " + a.slice(0, 180)));

const refresh = await runFlow("refresh-recovery", {
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
}, { refresh: true });

const slow = await runFlow("slow3g", {
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
}, { slow: true, cancel: true });
console.log("\nslow3g API calls:");
slow.filter((a) => a.includes("create-order")).forEach((a) => console.log("  " + a.slice(0, 180)));
