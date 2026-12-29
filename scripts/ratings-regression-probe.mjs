// Live regression test of the automatic star ratings on production:
//   1. POST a 5-star rating (instant save, no submit/approval)
//   2. GET the aggregate → count + average reflect it, "mine" shows 5
//   3. POST a 3-star update from the same device → updates in place
//      (count must NOT grow — one rating per device per product)
//   4. Admin API lists it → delete the test rating (cleanup)
const BASE = "https://www.hairlab.one";
const ADMIN = "hairlab2026";
const deviceId = "lag-probe-ratings-20261229";
const slug = "mane";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok });
  console.log(`${ok ? "PASS" : "FAIL"} — ${name}${detail ? ` (${detail})` : ""}`);
};

const post = async (body) => {
  const r = await fetch(`${BASE}/api/ratings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
};
const get = async (qs) =>
  (await fetch(`${BASE}/api/ratings?${qs}`)).json();

// 1) instant 5-star save
const s1 = await post({ slug, rating: 5, deviceId });
check("tap 5 stars → saved instantly", s1.status === 200 && s1.data.ok === true,
  `avg=${s1.data.ratings?.[slug]?.average} count=${s1.data.ratings?.[slug]?.count} mine=${s1.data.mine?.[slug]}`);

// 2) aggregate + mine via GET
const g1 = await get(`slugs=${slug}&deviceId=${deviceId}`);
const sum1 = g1.ratings?.[slug];
check("aggregate reflects the rating", sum1 && sum1.count >= 1 && sum1.average > 0,
  `avg=${sum1?.average} count=${sum1?.count}`);
check("customer sees their own stars", g1.mine?.[slug] === 5, `mine=${g1.mine?.[slug]}`);

// 3) same device updates to 3 stars — count must not grow
const s2 = await post({ slug, rating: 3, deviceId });
const g2 = await get(`slugs=${slug}&deviceId=${deviceId}`);
const sum2 = g2.ratings?.[slug];
check("customer can update their rating", g2.mine?.[slug] === 3, `mine=${g2.mine?.[slug]}`);
check("update did NOT create a duplicate", (sum2?.count ?? 0) === (sum1?.count ?? 0),
  `count ${sum1?.count} → ${sum2?.count}`);

// 4) founder panel lists it, then delete the test entry
const listRes = await fetch(`${BASE}/api/admin/ratings`, {
  headers: { "x-admin-passcode": ADMIN },
});
const list = await listRes.json().catch(() => ({}));
const entries = list.ratings || list.entries || list.all || [];
const mine = Array.isArray(entries)
  ? entries.find((e) => e.deviceId === deviceId || e.device === deviceId || String(e.id || "").includes(deviceId))
  : null;
check("founder panel lists the rating", listRes.status === 200 && !!mine,
  `${listRes.status}, ${Array.isArray(entries) ? entries.length + " entries" : "shape: " + Object.keys(list).join(",")}`);

if (mine?.id) {
  const del = await fetch(`${BASE}/api/admin/ratings`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-admin-passcode": ADMIN },
    body: JSON.stringify({ action: "delete", id: mine.id }),
  });
  check("test rating deleted (cleanup)", del.status === 200);
} else {
  // listAllRatings shape unknown — dump it so we can clean up manually
  console.log("\nAdmin list payload (for manual cleanup):");
  console.log(JSON.stringify(list).slice(0, 1200));
}

const failed = results.filter((r) => !r.ok);
console.log(failed.length === 0 ? "\nALL RATINGS CHECKS PASSED" : `\n${failed.length} CHECK(S) FAILED`);
