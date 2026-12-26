// Founder-editable runtime settings, stored in the database and edited
// from the /admin panel — the founder never has to open Vercel. Env vars,
// when present, take priority, so a Vercel-set value still wins if the
// founder ever chooses to pin one there.

import { getDb } from "./db";

const DEFAULT_UPI_ID = "hairlabhyd@okaxis";

export const SETTING_KEYS = {
  upiId: "upi_id",
  whatsappToken: "whatsapp_token",
  whatsappPhoneNumberId: "whatsapp_phone_number_id",
  whatsappDisplayNumber: "whatsapp_display_number",
} as const;

async function getSetting(key: string): Promise<string | null> {
  try {
    const db = await getDb();
    const row = await db.setting.findUnique({ where: { key } });
    return row?.value ?? null;
  } catch {
    // Table missing / cold-start race — behave as "not set".
    return null;
  }
}

export async function setSetting(key: string, value: string): Promise<void> {
  const db = await getDb();
  await db.setting.upsert({
    where: { key },
    update: { value },
    create: { key, value },
  });
}

// Where customer payments land. Precedence: env var > /admin setting > default.
export async function getUpiId(): Promise<string> {
  if (process.env.HAIRLAB_UPI_ID) return process.env.HAIRLAB_UPI_ID;
  return (await getSetting(SETTING_KEYS.upiId)) || DEFAULT_UPI_ID;
}

export async function getUpiIdSource(): Promise<"env" | "admin" | "default"> {
  if (process.env.HAIRLAB_UPI_ID) return "env";
  if (await getSetting(SETTING_KEYS.upiId)) return "admin";
  return "default";
}

// WhatsApp Cloud API credentials. Precedence: env vars > /admin settings.
export async function getWhatsAppConfig(): Promise<{
  token: string | null;
  phoneNumberId: string | null;
}> {
  const [token, phoneNumberId] = await Promise.all([
    getSetting(SETTING_KEYS.whatsappToken),
    getSetting(SETTING_KEYS.whatsappPhoneNumberId),
  ]);
  return {
    token: process.env.WHATSAPP_TOKEN || token,
    phoneNumberId: process.env.WHATSAPP_PHONE_NUMBER_ID || phoneNumberId,
  };
}
