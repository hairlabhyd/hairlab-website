// Local UI test of the instant ratings: homepage cards + product page.
import { chromium } from "playwright";

const b = await chromium.launch({ headless: true, args: ["--no-sandbox", "--disable-dev-shm-usage"] });
const ctx = await b.newContext({ viewport: { width: 390, height: 844 } });
const p = await ctx.newPage();
await p.addInitScript(() => {
  try { sessionStorage.setItem("hairlab_intro_seen", "true"); } catch {}
});

// Seed two ratings via the API first.
await p.goto("http://localhost:3100", { waitUntil: "domcontentloaded" }).catch(() => {});
for (const [slug, rating, dev] of [
  ["mane", 5, "seed-11111111-2222-3333"],
  ["mane", 4, "seed-99999999-8888-7777"],
]) {
  await fetch(`http://localhost:3100/api/ratings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ slug, rating, deviceId: dev }),
  });
}

// 1. Homepage — stars should appear on the Mane card.
await p.goto("http://localhost:3100", { waitUntil: "domcontentloaded", timeout: 30000 });
await p.waitForTimeout(3000);
const homeStars = await p.evaluate(() => {
  const cards = Array.from(document.querySelectorAll("h3"));
  const mane = cards.find((h) => h.textContent?.trim() === "Mane");
  if (!mane) return "Mane card not found";
  const card = mane.closest("div[class*='p-6']") || mane.parentElement?.parentElement;
  return card ? card.textContent?.slice(0, 120) : "no card";
});
console.log("HOMEPAGE Mane card:", homeStars);

// 2. Product page — ratings tab, tap a star.
await p.goto("http://localhost:3100/product/mane", { waitUntil: "domcontentloaded", timeout: 30000 });
await p.waitForTimeout(3500);
const headerStars = await p.evaluate(() => {
  const price = Array.from(document.querySelectorAll("p")).find((x) => x.textContent === "₹289");
  return price ? price.parentElement?.textContent?.slice(0, 100) : "no price";
});
console.log("PRODUCT header area:", headerStars);

// Click the RATINGS tab.
const tab = p.locator('button:has-text("Ratings")').first();
if (await tab.count()) {
  await tab.click();
  await p.waitForTimeout(800);
  const sectionText = await p.evaluate(() => document.body.innerText.slice(0, 400));
  console.log("TAB text snippet:", sectionText.split("\n").slice(0, 12).join(" | "));
  // Tap the 4th star.
  const starBtns = p.locator('[role="radiogroup"][aria-label="Your star rating"] button');
  const n = await starBtns.count();
  console.log("star buttons:", n);
  if (n === 5) {
    await starBtns.nth(3).click();
    await p.waitForTimeout(1500);
    const after = await p.evaluate(() => document.body.innerText.slice(0, 600));
    console.log("AFTER TAP:", after.split("\n").filter((l) => /rating|Saved|Updated|4\.|from/i.test(l)).slice(0, 8).join(" | "));
  }
}
await b.close();
