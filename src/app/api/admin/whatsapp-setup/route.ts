import { NextRequest, NextResponse } from "next/server";
import {
  getWhatsAppConfig,
  setSetting,
  SETTING_KEYS,
} from "@/lib/settings";

// ─────────────────────────────────────────────────────────────────
// WhatsApp auto-setup — the founder pastes ONE token, we do the rest.
//
//   1. Discover the WABA (WhatsApp Business Account) through the token:
//      me/businesses → owned_whatsapp_business_accounts → phone_numbers
//      → the phone_number_id, found without any dashboard digging.
//   2. Create all 5 message templates via the Message Templates API
//      → the founder never types a single {{1}} variable in Meta's UI.
//
// Idempotent: re-running re-creates or skips already-existing templates,
// so "Run auto-setup" is always safe to press again.
// ─────────────────────────────────────────────────────────────────

const GRAPH_VERSION = "v21.0";

function isAuthorized(req: NextRequest): boolean {
  const provided = req.headers.get("x-admin-passcode") || "";
  const expected =
    process.env.ADMIN_PASSCODE ||
    process.env.NEXT_PUBLIC_ADMIN_PASSCODE ||
    "hairlab2026";
  return provided.length > 0 && provided === expected;
}

// The five utility templates lib/whatsapp.ts sends. Names, category and
// parameter order MUST stay in sync with notifyCustomerWhatsApp().
const TEMPLATES: { name: string; bodyText: string }[] = [
  {
    name: "hl_order_received",
    bodyText:
      "Namaste {{1}}! 🌿 Order {{2}} is received (₹{{3}}). We'll confirm it within a few hours once payment is verified. Track live: {{4}} — HAIR LAB.",
  },
  {
    name: "hl_order_confirmed",
    bodyText:
      "Great news {{1}}! Payment for order {{2}} is verified ✅ Your order is CONFIRMED and hand-blending begins now (1-2 days). Track live: {{3}} — HAIR LAB.",
  },
  {
    name: "hl_order_confirmed_cod",
    bodyText:
      "Namaste {{1}}! Order {{2}} is confirmed ✅ Pay ₹{{3}} when it arrives (5-10 days). Track live: {{4}} — HAIR LAB.",
  },
  {
    name: "hl_order_shipped",
    bodyText:
      "{{1}}, order {{2}} has shipped 🚚 Arriving in 5-10 days. Track live: {{3}} — HAIR LAB.",
  },
  {
    name: "hl_order_payment_issue",
    bodyText:
      "{{1}}, we couldn't verify payment for order {{2}}. If you've paid, WhatsApp us at {{3}} and we'll fix it right away — HAIR LAB.",
  },
];

async function graph(
  path: string,
  token: string,
  init?: RequestInit
): Promise<{ ok: boolean; data: any }> {
  const res = await fetch(`https://graph.facebook.com/${GRAPH_VERSION}/${path}`, {
    ...init,
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
      ...(init?.headers || {}),
    },
  });
  const data = await res.json().catch(() => ({}));
  return { ok: res.ok, data };
}

function metaErr(data: any): string | null {
  return data?.error?.message || null;
}

// Token → WABA → first registered phone number. Walks every business the
// token can see, so it works for system-user tokens with one or many
// businesses attached. Returns null when nothing WhatsApp-shaped is found.
async function discoverNumber(
  token: string,
  steps: string[]
): Promise<{ wabaId: string; phoneNumberId: string; displayNumber: string } | null> {
  // Path 1 (the normal one): system-user token → its businesses → WABAs.
  const meBiz = await graph("me/businesses?fields=id,name", token);
  if (meBiz.ok && Array.isArray(meBiz.data?.data)) {
    for (const biz of meBiz.data.data.slice(0, 5)) {
      const wabas = await graph(
        `${biz.id}/owned_whatsapp_business_accounts?fields=id,name`,
        token
      );
      if (!wabas.ok || !Array.isArray(wabas.data?.data)) continue;
      for (const waba of wabas.data.data.slice(0, 5)) {
        const phones = await graph(
          `${waba.id}/phone_numbers?fields=id,display_phone_number,verified_name`,
          token
        );
        if (phones.ok && Array.isArray(phones.data?.data) && phones.data.data.length) {
          const p = phones.data.data[0];
          steps.push(`Found your number: ${p.display_phone_number || p.verified_name || "registered number"}`);
          return {
            wabaId: waba.id,
            phoneNumberId: p.id,
            displayNumber: p.display_phone_number || "",
          };
        }
      }
    }
  }

  // Path 2: token scoped directly to a single WABA (embedded-signup style
  // tokens answer /me with the WABA itself).
  const me = await graph("me?fields=id,name", token);
  if (me.ok && me.data?.id) {
    const phones = await graph(
      `${me.data.id}/phone_numbers?fields=id,display_phone_number,verified_name`,
      token
    );
    if (phones.ok && Array.isArray(phones.data?.data) && phones.data.data.length) {
      const p = phones.data.data[0];
      steps.push(`Found your number: ${p.display_phone_number || p.verified_name || "registered number"}`);
      return {
        wabaId: me.data.id,
        phoneNumberId: p.id,
        displayNumber: p.display_phone_number || "",
      };
    }
  }

  return null;
}

export async function POST(req: NextRequest) {
  if (!isAuthorized(req)) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  // Optional: a fresh token in the request body; otherwise use the stored
  // one (env-var override included via getWhatsAppConfig).
  const body = await req.json().catch(() => ({}));
  const incomingToken: string | undefined =
    typeof body?.whatsappToken === "string" && body.whatsappToken.trim().length > 20
      ? body.whatsappToken.trim()
      : undefined;
  if (incomingToken) {
    await setSetting(SETTING_KEYS.whatsappToken, incomingToken);
  }

  const { token } = await getWhatsAppConfig();
  if (!token) {
    return NextResponse.json(
      { error: "Paste your WhatsApp token first, then run auto-setup." },
      { status: 400 }
    );
  }

  const steps: string[] = [];

  // Step 1 — discover the WABA + phone number the token can reach.
  const found = await discoverNumber(token, steps);
  if (!found) {
    return NextResponse.json(
      {
        error:
          "This token can't see a WhatsApp Business number. Two checks in Meta Business Settings → System Users → your user: (1) the token needs the whatsapp_business_management permission, and (2) under Assign Assets, your WhatsApp Account must be assigned to this user. Then paste the token again.",
        steps: steps.length ? steps : ["Token accepted, but no WhatsApp number found on it"],
      },
      { status: 400 }
    );
  }

  // Step 2 — save the discovered phone_number_id (used when sending).
  await setSetting(SETTING_KEYS.whatsappPhoneNumberId, found.phoneNumberId);
  if (found.displayNumber) {
    await setSetting(SETTING_KEYS.whatsappDisplayNumber, found.displayNumber);
  }

  // Step 3 — create all 5 templates (idempotent).
  let created = 0;
  let skipped = 0;
  const failures: string[] = [];
  for (const t of TEMPLATES) {
    const res = await graph(`${found.wabaId}/message_templates`, token, {
      method: "POST",
      body: JSON.stringify({
        name: t.name,
        language: "en",
        category: "UTILITY",
        components: [{ type: "BODY", text: t.bodyText }],
      }),
    });
    if (res.ok) {
      created++;
      steps.push(`Template created: ${t.name} — Meta reviews it (usually minutes)`);
    } else {
      const err = metaErr(res.data) || "unknown error";
      if (/already exist|duplicate|name already/i.test(err)) {
        skipped++;
        steps.push(`Template already exists: ${t.name}`);
      } else {
        failures.push(`${t.name}: ${err}`);
      }
    }
  }

  return NextResponse.json({
    ok: failures.length === 0,
    phoneNumberId: found.phoneNumberId,
    displayNumber: found.displayNumber,
    templatesCreated: created,
    templatesSkipped: skipped,
    failures,
    steps,
  });
}
