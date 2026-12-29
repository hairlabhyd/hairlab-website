import { NextRequest, NextResponse } from "next/server";
import { getSession } from "@/lib/session";
import {
  listAddresses,
  addAddress,
  deleteAddress,
  setDefaultAddress,
} from "@/lib/customers";
import { z } from "zod";

// Saved shipping addresses for the signed-in customer.

export async function GET() {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  return NextResponse.json({ addresses: await listAddresses(session.email) });
}

const AddressSchema = z.object({
  action: z.enum(["add", "delete", "setDefault"]),
  // add:
  label: z.string().trim().max(30).optional(),
  customerName: z.string().trim().min(2).max(80).optional(),
  phone: z.string().trim().max(20).optional(),
  address: z.string().trim().min(5).max(300).optional(),
  city: z.string().trim().min(2).max(60).optional(),
  pincode: z.string().trim().regex(/^\d{6}$/).optional(),
  state: z.string().trim().min(2).max(60).optional(),
  makeDefault: z.boolean().optional(),
  // delete / setDefault:
  id: z.string().max(40).optional(),
});

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  const parsed = AddressSchema.safeParse(await req.json().catch(() => ({})));
  if (!parsed.success) {
    const msg = parsed.error.issues[0]?.message || "Invalid request";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
  const d = parsed.data;

  if (d.action === "add") {
    if (
      !d.customerName ||
      !d.phone ||
      !d.address ||
      !d.city ||
      !d.pincode ||
      !d.state
    ) {
      return NextResponse.json(
        { error: "Please fill in all address fields" },
        { status: 400 }
      );
    }
    const created = await addAddress(session.email, {
      label: d.label || "Home",
      customerName: d.customerName,
      phone: d.phone,
      address: d.address,
      city: d.city,
      pincode: d.pincode,
      state: d.state,
      makeDefault: d.makeDefault,
    });
    if (!created) {
      return NextResponse.json(
        { error: "Address limit reached (10). Remove one first." },
        { status: 400 }
      );
    }
    return NextResponse.json({ ok: true, addresses: await listAddresses(session.email) });
  }

  if (!d.id) {
    return NextResponse.json({ error: "Missing address id" }, { status: 400 });
  }

  if (d.action === "delete") {
    const ok = await deleteAddress(session.email, d.id);
    if (!ok) {
      return NextResponse.json({ error: "Address not found" }, { status: 404 });
    }
    return NextResponse.json({ ok: true, addresses: await listAddresses(session.email) });
  }

  // setDefault
  const ok = await setDefaultAddress(session.email, d.id);
  if (!ok) {
    return NextResponse.json({ error: "Address not found" }, { status: 404 });
  }
  return NextResponse.json({ ok: true, addresses: await listAddresses(session.email) });
}
