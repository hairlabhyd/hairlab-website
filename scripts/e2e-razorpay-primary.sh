#!/usr/bin/env bash
# ─────────────────────────────────────────────────────────────────
# E2E — Razorpay-primary payment architecture (local production build)
# Covers: COD journey, duplicate guards, online reuse, signature
# verification, webhook verification + amount check + idempotency,
# tracking API PII masking + repayment exposure.
# Run while the server is up on :3000 with the local test .env.
# ─────────────────────────────────────────────────────────────────
set -u
BASE="http://localhost:3000"
DB="file:/tmp/hairlab.db"
PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ✅ $1"; }
bad()  { FAIL=$((FAIL+1)); echo "  ❌ $1"; }
check() { # check <desc> <expected> <actual>
  if [ "$2" = "$3" ]; then ok "$1"; else bad "$1 (expected [$2] got [$3])"; fi
}
jqget() { jq -r "$1" 2>/dev/null || echo "JQ_ERR"; }

MANE_PRICE=28900        # ₹289
SHIPPING=5900           # ₹59 (subtotal < ₹799)
ONLINE_TOTAL=$((MANE_PRICE + SHIPPING))          # ₹348
COD_TOTAL=$((MANE_PRICE + SHIPPING + 3000))      # ₹378

db() { DATABASE_URL="$DB" node -e "
const {PrismaClient}=require('@prisma/client');const p=new PrismaClient();
(async()=>{ $1 await p.\$disconnect(); })().catch(e=>{console.error(e.message);process.exit(1)})"; }

# ── 1. Razorpay status ─────────────────────────────────────────
echo "── 1. razorpay-status"
S=$(curl -s -m 10 "$BASE/api/checkout/razorpay-status")
check "keys configured → online available" "true" "$(echo "$S" | jqget '.available')"

# ── 2. COD order E2E ────────────────────────────────────────────
echo "── 2. COD journey"
COD1=$(curl -s -m 20 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -d '{
  "customerName":"E2E Cod Tester","customerEmail":"cod@test.local","customerPhone":"9810011122",
  "shippingAddress":"12 Test Lane","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"cod","items":[{"id":"mane","quantity":1}]}')
COD1_ID=$(echo "$COD1" | jqget '.orderId')
check "COD order created" "true" "$([ -n "$COD1_ID" ] && [ "$COD1_ID" != "null" ] && echo true || echo false)"
check "COD amount = ₹378 (289+59+30)" "$COD_TOTAL" "$(echo "$COD1" | jqget '.amount')"
T=$(curl -s -m 10 "$BASE/api/orders/$COD1_ID")
check "COD status CONFIRMED" "CONFIRMED" "$(echo "$T" | jqget '.status')"
check "tracking masks phone" "••••• 1122" "$(echo "$T" | jqget '.phoneMasked')"
check "no email in tracking payload" "null" "$(echo "$T" | jqget '.customerEmail')"

# ── 3. COD duplicate guard ──────────────────────────────────────
echo "── 3. COD duplicate guard"
COD2=$(curl -s -m 20 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -d '{
  "customerName":"E2E Cod Tester","customerEmail":"cod@test.local","customerPhone":"9810011122",
  "shippingAddress":"12 Test Lane","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"cod","items":[{"id":"mane","quantity":1}]}')
check "duplicate COD returns SAME order id" "$COD1_ID" "$(echo "$COD2" | jqget '.orderId')"
check "duplicate flag set" "true" "$(echo "$COD2" | jqget '.duplicate')"

# ── 4. Online order: graceful gateway failure + reuse ───────────
echo "── 4. online create with unreachable gateway (fake keys)"
ON1_CODE=$(curl -s -o /dev/null -w "%{http_code}" -m 30 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -d '{
  "customerName":"E2E Online Tester","customerEmail":"online@test.local","customerPhone":"9820022233",
  "shippingAddress":"34 Test Road","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"online","items":[{"id":"mane","quantity":1}]}')
check "gateway failure → 502 (not 500)" "502" "$ON1_CODE"
ON1B=$(curl -s -m 30 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -d '{
  "customerName":"E2E Online Tester","customerEmail":"online@test.local","customerPhone":"9820022233",
  "shippingAddress":"34 Test Road","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"online","items":[{"id":"mane","quantity":1}]}')
ROWS=$(db "const c=await p.order.count({where:{customerPhone:'9820022233'}});console.log(c);")
check "two attempts → exactly ONE order row (reuse, no twin)" "1" "$ROWS"

# ── 5. Repayment data on tracking + verify (HMAC + idempotency) ─
echo "── 5. verify: signature, PAID claim, idempotency"
ON_ID=$(db "const o=await p.order.findFirst({where:{customerPhone:'9820022233'}});console.log(o.id);")
RZP_ORDER="order_test_E2E$(date +%s)"
db "await p.order.update({where:{id:'$ON_ID'},data:{razorpayOrderId:'$RZP_ORDER'}});" >/dev/null
T2=$(curl -s -m 10 "$BASE/api/orders/$ON_ID")
check "CREATED online order exposes razorpayOrderId" "$RZP_ORDER" "$(echo "$T2" | jqget '.razorpayOrderId')"
check "CREATED online order exposes publishable key" "rzp_test_fakehairlab" "$(echo "$T2" | jqget '.key')"
check "no full phone / email in tracking" "true" "$(echo "$T2" | jq 'has("customerPhone") or has("customerEmail") | not' | tr -d ' ')"

RZP_PAY="pay_test_E2E$(date +%s)"
SIG=$(node -e "const c=require('crypto');console.log(c.createHmac('sha256','test_secret_hairlab_e2e').update('$RZP_ORDER|$RZP_PAY').digest('hex'))")
V1=$(curl -s -m 20 -X POST "$BASE/api/checkout/verify" -H "Content-Type: application/json" -d "{
  \"orderId\":\"$ON_ID\",\"razorpayOrderId\":\"$RZP_ORDER\",\"razorpayPaymentId\":\"$RZP_PAY\",
  \"razorpaySignature\":\"$SIG\",\"paymentMethod\":\"online\"}")
check "valid signature → PAID" "PAID" "$(echo "$V1" | jqget '.status')"
V2=$(curl -s -m 20 -X POST "$BASE/api/checkout/verify" -H "Content-Type: application/json" -d "{
  \"orderId\":\"$ON_ID\",\"razorpayOrderId\":\"$RZP_ORDER\",\"razorpayPaymentId\":\"$RZP_PAY\",
  \"razorpaySignature\":\"$SIG\",\"paymentMethod\":\"online\"}")
check "replay → idempotent, stays PAID" "PAID" "$(echo "$V2" | jqget '.status')"
check "replay flagged idempotent" "true" "$(echo "$V2" | jqget '.idempotent')"
T3=$(curl -s -m 10 "$BASE/api/orders/$ON_ID")
check "PAID order hides repayment key" "null" "$(echo "$T3" | jqget '.key')"

# tampered signature must NOT mark paid
curl -s -o /dev/null -m 30 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -d '{
  "customerName":"E2E Tamper","customerEmail":"tamper@test.local","customerPhone":"9830033344",
  "shippingAddress":"56 Test Ave","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"online","items":[{"id":"neelam","quantity":1}]}'
ON2_ID=$(db "const o=await p.order.findFirst({where:{customerPhone:'9830033344'}});console.log(o.id);")
db "await p.order.update({where:{id:'$ON2_ID'},data:{razorpayOrderId:'order_test_TAMPER'}});" >/dev/null
VT_CODE=$(curl -s -o /dev/null -w "%{http_code}" -m 20 -X POST "$BASE/api/checkout/verify" -H "Content-Type: application/json" -d "{
  \"orderId\":\"$ON2_ID\",\"razorpayOrderId\":\"order_test_TAMPER\",\"razorpayPaymentId\":\"pay_test_TAMPER\",
  \"razorpaySignature\":\"deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef\",\"paymentMethod\":\"online\"}")
check "tampered signature → 400 rejected" "400" "$VT_CODE"
VT_STATUS=$(curl -s -m 10 "$BASE/api/orders/$ON2_ID" | jqget '.status')
check "tampered order NOT paid" "false" "$([ "$VT_STATUS" = "PAID" ] && echo true || echo false)"

# ── 6. Webhook: signature, amount check, idempotency ────────────
echo "── 6. webhook"
db "await p.order.create({data:{id:'HL-E2EWEB1',customerName:'E2E Webhook',customerEmail:'wh@test.local',
  customerPhone:'9840044455',shippingAddress:'78 Test St',shippingCity:'Hyderabad',shippingPincode:'500029',
  shippingState:'Telangana',amount:$ONLINE_TOTAL,itemsTotal:$MANE_PRICE,shipping:$SHIPPING,paymentMethod:'online',
  status:'CREATED',razorpayOrderId:'order_test_WH1'}});" >/dev/null
WH_BODY="{\"event\":\"payment.captured\",\"payload\":{\"payment\":{\"entity\":{\"id\":\"pay_test_WH1\",\"order_id\":\"order_test_WH1\",\"amount\":$ONLINE_TOTAL,\"status\":\"captured\",\"currency\":\"INR\"}}}}"
WH_SIG=$(node -e "const c=require('crypto');console.log(c.createHmac('sha256','test_webhook_secret_e2e').update(process.argv[1]).digest('hex'))" "$WH_BODY")
WH1=$(curl -s -m 15 -X POST "$BASE/api/webhooks/razorpay" -H "Content-Type: application/json" -H "x-razorpay-signature: $WH_SIG" -d "$WH_BODY")
check "webhook (signed, amount ok) → PAID" "PAID" "$(echo "$WH1" | jqget '.status')"
WH2=$(curl -s -m 15 -X POST "$BASE/api/webhooks/razorpay" -H "Content-Type: application/json" -H "x-razorpay-signature: $WH_SIG" -d "$WH_BODY")
check "webhook replay → idempotent" "true" "$(echo "$WH2" | jqget '.idempotent')"
# amount mismatch must NOT confirm
db "await p.order.create({data:{id:'HL-E2EWEB2',customerName:'E2E Webhook2',customerEmail:'wh2@test.local',
  customerPhone:'9850055566',shippingAddress:'79 Test St',shippingCity:'Hyderabad',shippingPincode:'500029',
  shippingState:'Telangana',amount:$ONLINE_TOTAL,itemsTotal:$MANE_PRICE,shipping:$SHIPPING,paymentMethod:'online',
  status:'CREATED',razorpayOrderId:'order_test_WH2'}});" >/dev/null
BAD_BODY="{\"event\":\"payment.captured\",\"payload\":{\"payment\":{\"entity\":{\"id\":\"pay_test_WH2\",\"order_id\":\"order_test_WH2\",\"amount\":100,\"status\":\"captured\",\"currency\":\"INR\"}}}}"
BAD_SIG=$(node -e "const c=require('crypto');console.log(c.createHmac('sha256','test_webhook_secret_e2e').update(process.argv[1]).digest('hex'))" "$BAD_BODY")
WHB_CODE=$(curl -s -o /dev/null -w "%{http_code}" -m 15 -X POST "$BASE/api/webhooks/razorpay" -H "Content-Type: application/json" -H "x-razorpay-signature: $BAD_SIG" -d "$BAD_BODY")
check "webhook amount mismatch → 400 rejected" "400" "$WHB_CODE"
check "mismatched order stays CREATED" "CREATED" "$(curl -s -m 10 "$BASE/api/orders/HL-E2EWEB2" | jqget '.status')"
WHU_CODE=$(curl -s -o /dev/null -w "%{http_code}" -m 15 -X POST "$BASE/api/webhooks/razorpay" -H "Content-Type: application/json" -d "$WH_BODY")
check "unsigned webhook → 400 rejected" "400" "$WHU_CODE"

# ── 7. Price tampering + unknown product ────────────────────────
echo "── 7. price tampering"
TAMPER_CODE=$(curl -s -o /dev/null -w "%{http_code}" -m 20 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -d '{
  "customerName":"E2E Tamper Price","customerEmail":"pt@test.local","customerPhone":"9860066677",
  "shippingAddress":"90 Test St","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"cod","items":[{"id":"mane","quantity":1,"price":100}]}')
check "browser price field ignored (server prices anyway)" "200" "$TAMPER_CODE"
TAMPER_TOTAL=$(curl -s -m 20 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -d '{
  "customerName":"E2E Tamper Price","customerEmail":"pt@test.local","customerPhone":"9860066677",
  "shippingAddress":"90 Test St","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"cod","items":[{"id":"mane","quantity":1,"price":100}]}' | jqget '.amount')
check "amount still server-priced ₹378 despite price:100" "$COD_TOTAL" "$TAMPER_TOTAL"
BADID_CODE=$(curl -s -o /dev/null -w "%{http_code}" -m 20 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -d '{
  "customerName":"E2E Bad Product","customerEmail":"bp@test.local","customerPhone":"9870077788",
  "shippingAddress":"91 Test St","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"cod","items":[{"id":"nonexistent","quantity":1}]}')
check "unknown product → 400" "400" "$BADID_CODE"

# ── 8. Cart-signature edge case ─────────────────────────────────
echo "── 8. cart signature (same total, different cart)"
XF="203.0.113.99"  # distinct rate bucket for this section
mk() { curl -s -m 30 -X POST "$BASE/api/checkout/create-order" -H "Content-Type: application/json" -H "X-Forwarded-For: $XF" -d "$1"; }
OJAS='{"customerName":"E2E Sig","customerEmail":"sig@test.local","customerPhone":"9890099900",
  "shippingAddress":"11 Sig St","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"online","items":[{"id":"ojas","quantity":2}]}'
KARU='{"customerName":"E2E Sig","customerEmail":"sig@test.local","customerPhone":"9890099900",
  "shippingAddress":"11 Sig St","shippingCity":"Hyderabad","shippingPincode":"500029","shippingState":"Telangana",
  "paymentMethod":"online","items":[{"id":"karu","quantity":2}]}'
mk "$OJAS" >/dev/null   # cart A: 2×Ojas (₹378) — 502 expected (fake keys)
mk "$KARU" >/dev/null   # cart B: 2×Kāru (₹378, SAME total, different cart)
mk "$OJAS" >/dev/null   # cart A again → must REUSE the first order
SIG_ROWS=$(db "const r=await p.order.findMany({where:{customerPhone:'9890099900'},include:{items:true},orderBy:{createdAt:'asc'}});
console.log(r.length+'|'+r.map(o=>o.items.map(i=>i.productId+'x'+i.quantity).join(',')).join(' ; '));")
check "same-total different carts → 2 orders (no confusion)" "2|ojasx2 ; karux2" "$SIG_ROWS"

echo ""
echo "══════════════════════════════════"
echo "E2E RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" = "0" ]
