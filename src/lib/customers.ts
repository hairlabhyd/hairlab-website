// ─────────────────────────────────────────────────────────────────
// CUSTOMER ACCOUNTS — lightweight, email-keyed profiles stored in
// the same SQLite DB as orders. Created automatically on first
// login (email OTP) or first order (guest checkout): a guest who
// later logs in with the same email sees those orders too.
// ─────────────────────────────────────────────────────────────────

import { getDb } from "./db";

export interface SavedAddress {
  id: string;
  label: string;
  customerName: string;
  phone: string;
  address: string;
  city: string;
  pincode: string;
  state: string;
  isDefault: boolean;
}

// Get-or-create the customer row for an email.
export async function getOrCreateCustomer(email: string): Promise<{
  id: string;
  email: string;
  name: string;
  phone: string;
}> {
  const db = await getDb();
  const normalized = email.toLowerCase().trim();
  const existing = await db.customer.findUnique({ where: { email: normalized } });
  if (existing) {
    return {
      id: existing.id,
      email: existing.email,
      name: existing.name || "",
      phone: existing.phone || "",
    };
  }
  const created = await db.customer.create({
    data: {
      id: `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`,
      email: normalized,
      name: "",
      phone: "",
    },
  });
  return { id: created.id, email: created.email, name: "", phone: "" };
}

// Keep the customer's profile fresh with whatever they last used at
// checkout (so prefill is always their latest details).
export async function touchCustomerProfile(
  email: string,
  name: string,
  phone: string
): Promise<void> {
  try {
    const db = await getDb();
    const customer = await getOrCreateCustomer(email);
    await db.customer.update({
      where: { id: customer.id },
      data: {
        name: name || undefined,
        phone: phone || undefined,
      },
    });
  } catch {
    // Profile sync is a bonus — never block an order on it.
  }
}

export async function listAddresses(email: string): Promise<SavedAddress[]> {
  const db = await getDb();
  const customer = await db.customer.findUnique({
    where: { email: email.toLowerCase().trim() },
    include: { addresses: true },
  });
  if (!customer) return [];
  return (customer.addresses as any[])
    .map((a) => ({
      id: a.id,
      label: a.label,
      customerName: a.customerName,
      phone: a.phone,
      address: a.address,
      city: a.city,
      pincode: a.pincode,
      state: a.state,
      isDefault: a.isDefault,
    }))
    .sort((a, b) => (a.isDefault === b.isDefault ? 0 : a.isDefault ? -1 : 1));
}

export async function addAddress(
  email: string,
  addr: {
    label: string;
    customerName: string;
    phone: string;
    address: string;
    city: string;
    pincode: string;
    state: string;
    makeDefault?: boolean;
  }
): Promise<SavedAddress | null> {
  const db = await getDb();
  const customer = await getOrCreateCustomer(email);

  const existing = await db.address.count({
    where: { customerId: customer.id },
  });
  if (existing >= 10) return null; // sane cap

  if (addr.makeDefault || existing === 0) {
    await db.address.updateMany({
      where: { customerId: customer.id },
      data: { isDefault: false },
    });
  }

  const row = await db.address.create({
    data: {
      id: `a${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`,
      customerId: customer.id,
      label: addr.label.slice(0, 30),
      customerName: addr.customerName.slice(0, 80),
      phone: addr.phone.slice(0, 20),
      address: addr.address.slice(0, 300),
      city: addr.city.slice(0, 60),
      pincode: addr.pincode.slice(0, 10),
      state: addr.state.slice(0, 60),
      isDefault: Boolean(addr.makeDefault || existing === 0),
    },
  });
  return {
    id: row.id,
    label: row.label,
    customerName: row.customerName,
    phone: row.phone,
    address: row.address,
    city: row.city,
    pincode: row.pincode,
    state: row.state,
    isDefault: row.isDefault,
  };
}

export async function deleteAddress(email: string, addressId: string): Promise<boolean> {
  const db = await getDb();
  const customer = await db.customer.findUnique({
    where: { email: email.toLowerCase().trim() },
  });
  if (!customer) return false;
  try {
    await db.address.delete({
      where: { id: addressId, customerId: customer.id },
    });
    return true;
  } catch {
    return false;
  }
}

export async function setDefaultAddress(email: string, addressId: string): Promise<boolean> {
  const db = await getDb();
  const customer = await db.customer.findUnique({
    where: { email: email.toLowerCase().trim() },
  });
  if (!customer) return false;
  const owned = await db.address.findFirst({
    where: { id: addressId, customerId: customer.id },
  });
  if (!owned) return false;
  await db.address.updateMany({
    where: { customerId: customer.id },
    data: { isDefault: false },
  });
  await db.address.update({
    where: { id: addressId },
    data: { isDefault: true },
  });
  return true;
}

// Order history for the account page (by email, newest first).
export async function ordersForCustomer(email: string, limit = 50) {
  const db = await getDb();
  const rows = await db.order.findMany({
    where: { customerEmail: email.toLowerCase().trim() },
    orderBy: { createdAt: "desc" },
    take: limit,
    include: { items: true },
  });
  return rows.map((o: any) => ({
    id: o.id,
    amount: o.amount,
    paymentMethod: o.paymentMethod,
    status: o.status,
    createdAt: o.createdAt instanceof Date ? o.createdAt.toISOString() : o.createdAt,
    items: (o.items || []).map((i: any) => ({
      name: i.name,
      quantity: i.quantity,
      price: i.price,
    })),
  }));
}
