// Production test: tappable star ratings directly on the homepage
// product cards (the founder's requirement). Mobile viewport, real
// taps, verifies save + aggregate update + Add/View untouched, then
// cleans up the test rating via the admin API.
import { chromium } from "playwright";

const BASE = "https://www.hairlab.one";
const PASSCODE = "hairlab-sruwa-8842-KX";
const DEVICE_ID = "card-tap-test-20261230";
const results = [];
const check = (n, ok, d = "") => { results.push(ok); console.log(`${ok ? "PASS" : "FAIL"} — ${n}${d ? `  [${d}]` : ""}`); };

const browser = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const ctx = await browser.newContext({
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
  viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2,
});
const page = await ctx.newPage();
await page.addInitScript(() => {
  try { sessionStorage.setItem("hairlab_intro_seen", "true"); } catch {}
  // Use a known device id so cleanup is deterministic.
  try { localStorage.setItem("hairlab_device_id", "card-tap-test-20261230"); } catch {}
});

await page.goto(`${BASE}/`, { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForTimeout(5000);

// Scroll the shop grid into view.
await page.evaluate(() => document.querySelector("#shop")?.scrollIntoView({ block: "start" }));
await page.waitForTimeout(1500);

// The interactive stars on cards: role=radiogroup with aria-label starting "Rate "
const groups = page.locator('[role="radiogroup"][aria-label^="Rate "]');
const groupCount = await groups.count();
check("interactive star rows render on all product cards", groupCount >= 4, `${groupCount} cards`);

if (groupCount >= 4) {
  // Tap the 4th star on the FIRST card (Mane).
  const maneStars = groups.first().locator('[role="radio"]');
  const starCount = await maneStars.count();
  check("five tappable stars per card", starCount === 5, `${starCount} stars`);

  await maneStars.nth(3).tap();
  await page.waitForTimeout(2500);

  // Toast confirmation
  const body = await page.evaluate(() => document.body.innerText);
  check("save confirmation appears", /saved|thank you|4 star/i.test(body), body.match(/Saved[^\n]*/)?.[0]?.slice(0, 40) || "");

  // The label next to the stars should now show avg/count ("yours")
  const label = await groups.first().evaluate((el) => el.parentElement?.innerText || "");
  check("card shows average + count after rating", /4\.0\s*\(1\)|yours/i.test(label), label.slice(0, 60));

  await page.screenshot({ path: "/tmp/card-ratings-after-tap.png", fullPage: false });
}

// Add/View buttons still present and functional
const addBtn = await page.locator("button", { hasText: /^Add$/ }).count();
const viewBtn = await page.locator("a", { hasText: /^View$/ }).count();
check("Add buttons unchanged on cards", addBtn >= 4, `${addBtn}`);
check("View buttons unchanged on cards", viewBtn >= 4, `${viewBtn}`);

// Aggregate via API (any instance)
const api = await (await fetch(`${BASE}/api/ratings?slugs=mane`)).json();
check("aggregate reflects the card tap", api.ratings?.mane?.count === 1 && Math.round(api.ratings.mane.average) === 4,
  `avg=${api.ratings?.mane?.average} count=${api.ratings?.mane?.count}`);

// Product detail page: header stars + Ratings tab still work
await page.goto(`${BASE}/product/mane`, { waitUntil: "domcontentloaded", timeout: 60000 });
await page.waitForTimeout(4000);
const pdBody = await page.evaluate(() => document.body.innerText);
check("product page unaffected (stars/price present)", /RATINGS/i.test(pdBody) && /289/.test(pdBody));

// Cleanup: delete the test rating
const list = await (await fetch(`${BASE}/api/admin/ratings`, { headers: { "x-admin-passcode": PASSCODE } })).json();
const row = (list.rows || []).find((r) => r.deviceId === DEVICE_ID);
if (row) {
  const del = await fetch(`${BASE}/api/admin/ratings`, {
    method: "POST", headers: { "Content-Type": "application/json", "x-admin-passcode": PASSCODE },
    body: JSON.stringify({ action: "delete", id: row.id }),
  });
  check("cleanup: test rating deleted", del.status === 200);
} else {
  check("cleanup: test rating found for deletion", false, JSON.stringify(list).slice(0, 120));
}
const after = await (await fetch(`${BASE}/api/ratings?slugs=mane`)).json();
check("production back to clean state", after.ratings?.mane?.count === 0, `count=${after.ratings?.mane?.count}`);

await browser.close();
const failed = results.filter((r) => !r).length;
console.log(failed === 0 ? `\n═══ ALL ${results.length} CARD-RATINGS CHECKS PASSED ═══` : `\n═══ ${failed}/${results.length} FAILED ═══`);
process.exit(failed ? 1 : 0);
