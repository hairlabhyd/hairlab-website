import { NextRequest, NextResponse } from "next/server";
import { getSession, SESSION_COOKIE, logoutCookieOptions } from "@/lib/session";
import {
  listAddresses,
  ordersForCustomer,
  getOrCreateCustomer,
} from "@/lib/customers";

// GET — the account page's single bootstrap call:
//   { signedIn, profile: {email, name, phone}, orders, addresses }
export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ signedIn: false });
  }

  // Self-heal: if the DB was recycled, recreate the row silently.
  await getOrCreateCustomer(session.email).catch(() => null);

  const [orders, addresses] = await Promise.all([
    ordersForCustomer(session.email).catch(() => []),
    listAddresses(session.email).catch(() => []),
  ]);

  return NextResponse.json({
    signedIn: true,
    profile: {
      email: session.email,
      name: session.name,
      phone: session.phone,
    },
    orders,
    addresses,
  });
}

// DELETE — log out (clears the session cookie).
export async function DELETE() {
  const res = NextResponse.json({ success: true });
  res.cookies.set(SESSION_COOKIE, "", logoutCookieOptions());
  return res;
}
