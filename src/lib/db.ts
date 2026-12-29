import { PrismaClient } from '@prisma/client'

// Resolve DATABASE_URL with a Vercel-safe fallback.
// On Vercel serverless the filesystem is read-only EXCEPT /tmp, so SQLite
// must live there. We auto-create the directory and apply the schema on cold
// start so the app "just works" without a manual migration step.
function resolveDatabaseUrl(): string {
  let url = process.env.DATABASE_URL
  if (!url || url.includes('file:/home/z/') || url === 'file:./dev.db') {
    // Use a writable /tmp path on Vercel / production serverless
    url = 'file:/tmp/hairlab.db'
    process.env.DATABASE_URL = url
  }
  return url
}

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  __prismaSchemaReady?: boolean
}

async function ensureSchema(client: PrismaClient) {
  if (globalForPrisma.__prismaSchemaReady) return
  try {
    // Create tables idempotently if they don't exist.
    // This mirrors prisma/schema.prisma — kept in sync manually.
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Product" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "slug" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "subtitle" TEXT NOT NULL,
      "description" TEXT NOT NULL,
      "price" INTEGER NOT NULL,
      "volume" TEXT NOT NULL,
      "image" TEXT NOT NULL,
      "tagline" TEXT,
      "nights" INTEGER,
      "accentFrom" TEXT NOT NULL,
      "accentTo" TEXT NOT NULL,
      "ingredients" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )`
    await client.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS "Product_slug_key" ON "Product"("slug")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Order" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "razorpayOrderId" TEXT,
      "razorpayPaymentId" TEXT,
      "razorpaySignature" TEXT,
      "customerName" TEXT NOT NULL,
      "customerEmail" TEXT NOT NULL,
      "customerPhone" TEXT NOT NULL,
      "shippingAddress" TEXT NOT NULL,
      "shippingCity" TEXT NOT NULL,
      "shippingPincode" TEXT NOT NULL,
      "shippingState" TEXT NOT NULL,
      "amount" INTEGER NOT NULL,
      "itemsTotal" INTEGER NOT NULL DEFAULT 0,
      "shipping" INTEGER NOT NULL DEFAULT 0,
      "codFee" INTEGER NOT NULL DEFAULT 0,
      "currency" TEXT NOT NULL DEFAULT 'INR',
      "paymentMethod" TEXT NOT NULL DEFAULT 'online',
      "utr" TEXT,
      "status" TEXT NOT NULL DEFAULT 'CREATED',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
    )`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "OrderItem" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "orderId" TEXT NOT NULL,
      "productId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "price" INTEGER NOT NULL,
      "quantity" INTEGER NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE
    )`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Otp" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "email" TEXT NOT NULL,
      "code" TEXT NOT NULL,
      "attempts" INTEGER NOT NULL DEFAULT 0,
      "verified" BOOLEAN NOT NULL DEFAULT 0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "expiresAt" DATETIME NOT NULL,
      "lastFailedAt" DATETIME
    )`
    await client.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS "Otp_email_key" ON "Otp"("email")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Setting" (
      "key" TEXT PRIMARY KEY NOT NULL,
      "value" TEXT NOT NULL,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Review" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "productSlug" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "rating" INTEGER NOT NULL,
      "text" TEXT,
      "verified" BOOLEAN NOT NULL DEFAULT 0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Rating" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "productSlug" TEXT NOT NULL,
      "rating" INTEGER NOT NULL,
      "deviceId" TEXT NOT NULL,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS "Rating_slug_device_key" ON "Rating"("productSlug", "deviceId")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Customer" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "email" TEXT NOT NULL,
      "name" TEXT NOT NULL DEFAULT '',
      "phone" TEXT NOT NULL DEFAULT '',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS "Customer_email_key" ON "Customer"("email")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Address" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "customerId" TEXT NOT NULL,
      "label" TEXT NOT NULL DEFAULT 'Home',
      "customerName" TEXT NOT NULL,
      "phone" TEXT NOT NULL,
      "address" TEXT NOT NULL,
      "city" TEXT NOT NULL,
      "pincode" TEXT NOT NULL,
      "state" TEXT NOT NULL,
      "isDefault" BOOLEAN NOT NULL DEFAULT 0,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE
    )`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "NotificationLog" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "orderId" TEXT,
      "channel" TEXT NOT NULL,
      "event" TEXT NOT NULL,
      "recipient" TEXT NOT NULL,
      "sent" BOOLEAN NOT NULL DEFAULT 0,
      "error" TEXT,
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    globalForPrisma.__prismaSchemaReady = true
  } catch (e) {
    // Schema already exists — ignore.
    globalForPrisma.__prismaSchemaReady = true
  }
}

resolveDatabaseUrl()

export const db =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  })

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

// Ensure schema exists before any query. Fire-and-forget on the client —
// callers can await db.$connect() then query; ensureSchema runs first.
export async function getDb(): Promise<PrismaClient> {
  await ensureSchema(db)
  return db
}
