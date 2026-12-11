import { NextResponse } from "next/server";

// Tells the frontend whether Razorpay keys are configured.
// If true, the cart surfaces a premium "Card / UPI" option that uses Razorpay's
// hosted checkout (auto-verified, zero friction). If false, only manual UPI +
// COD are shown.
export async function GET() {
  const keyId = process.env.RAZORPAY_KEY_ID;
  const keySecret = process.env.RAZORPAY_KEY_SECRET;

  const available = Boolean(
    keyId &&
      keySecret &&
      !keyId.includes("YOUR_") &&
      !keyId.includes("rzp_test_YOUR") &&
      !keySecret.includes("YOUR_")
  );

  return NextResponse.json({ available });
}
