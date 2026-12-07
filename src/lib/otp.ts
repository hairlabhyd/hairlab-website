// OTP storage backed by the database (Prisma Otp model).
// Previously in-memory Map — broke on Vercel serverless (each instance had
// its own Map, so "send OTP" on instance A then "verify" on instance B failed
// with "No OTP found" / "wrong OTP"). DB storage fixes this.

import { getDb } from "./db";

const OTP_TTL_MS = 10 * 60 * 1000; // 10 minutes
const RETRY_COOLDOWN_MS = 60 * 60 * 1000; // 1 hour after failed verification
const MAX_ATTEMPTS = 5;

export function generateOtp(): string {
  return Math.floor(100000 + Math.random() * 900000).toString();
}

export async function createOtp(email: string): Promise<{ code: string; isNew: boolean }> {
  const db = await getDb();
  const now = new Date();
  const expiresAt = new Date(now.getTime() + OTP_TTL_MS);

  // Check if there's a failed OTP within the 1-hour cooldown
  const existing = await db.otp.findUnique({ where: { email } });
  if (existing && existing.lastFailedAt) {
    const timeSinceLastFail = now.getTime() - existing.lastFailedAt.getTime();
    if (timeSinceLastFail < RETRY_COOLDOWN_MS) {
      const minutesLeft = Math.ceil((RETRY_COOLDOWN_MS - timeSinceLastFail) / (60 * 1000));
      throw new Error(`Please wait ${minutesLeft} minute(s) before requesting a new OTP.`);
    }
  }

  const code = generateOtp();
  await db.otp.upsert({
    where: { email },
    create: {
      email,
      code,
      attempts: 0,
      verified: false,
      createdAt: now,
      expiresAt,
      lastFailedAt: null,
    },
    update: {
      code,
      attempts: 0,
      verified: false,
      createdAt: now,
      expiresAt,
      lastFailedAt: null,
    },
  });

  return { code, isNew: true };
}

export async function verifyOtp(email: string, code: string): Promise<{ success: boolean; reason?: string }> {
  const db = await getDb();
  const entry = await db.otp.findUnique({ where: { email } });
  const now = new Date();

  if (!entry) {
    return { success: false, reason: "No OTP found. Please request a new one." };
  }

  if (entry.verified) {
    return { success: true };
  }

  if (now > entry.expiresAt) {
    return { success: false, reason: "OTP expired. Please request a new one." };
  }

  if (entry.attempts >= MAX_ATTEMPTS) {
    await db.otp.update({
      where: { email },
      data: { lastFailedAt: now },
    });
    return {
      success: false,
      reason: "Too many failed attempts. Please wait 1 hour before requesting a new OTP.",
    };
  }

  const newAttempts = entry.attempts + 1;

  if (entry.code !== code) {
    const attemptsLeft = MAX_ATTEMPTS - newAttempts;
    if (attemptsLeft <= 0) {
      await db.otp.update({
        where: { email },
        data: { attempts: newAttempts, lastFailedAt: now },
      });
      return {
        success: false,
        reason: "Too many failed attempts. Please wait 1 hour before requesting a new OTP.",
      };
    }
    await db.otp.update({
      where: { email },
      data: { attempts: newAttempts },
    });
    return {
      success: false,
      reason: `Wrong OTP. ${attemptsLeft} attempt(s) left.`,
    };
  }

  await db.otp.update({
    where: { email },
    data: { verified: true, attempts: newAttempts },
  });
  return { success: true };
}

export async function isOtpVerified(email: string): Promise<boolean> {
  const db = await getDb();
  const entry = await db.otp.findUnique({ where: { email } });
  if (!entry) return false;
  if (entry.verified && Date.now() - entry.createdAt.getTime() < 60 * 60 * 1000) {
    return true;
  }
  return false;
}
