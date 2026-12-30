import { PrismaClient } from '@prisma/client'
import { PrismaClient as PgPrismaClient } from '@/generated/pg'

// ─────────────────────────────────────────────────────────────────
// DATABASE — two modes, chosen at runtime by the connection URL:
//
//   postgres (durable, the permanent business database)
//     When POSTGRES_PRISMA_URL / DATABASE_URL points at Postgres
//     (Vercel Postgres / Neon — connected in the Vercel dashboard
//     under Storage), every business record survives deployments
//     and serverless instance recycling: orders, payment
//     references, customers, addresses, ratings, settings, OTPs,
//     notification logs. The schema is created idempotently on
//     first use (CREATE TABLE IF NOT EXISTS) — no migration step
//     needed.
//
//   sqlite (ephemeral fallback)
//     A writable /tmp file per serverless instance. Used only
//     until the hosted Postgres is connected. Orders are still
//     recoverable cross-instance from Razorpay notes (see
//     lib/orders.ts), but ratings/settings/OTPs are per-instance.
//
// The switch is zero-config: connecting the database in Vercel
// injects the env vars, the next request picks them up, done.
// ─────────────────────────────────────────────────────────────────

function isPostgresUrl(url: string | undefined): boolean {
  return Boolean(url && (url.startsWith('postgres://') || url.startsWith('postgresql://')))
}

// Normalise a hosted-Postgres URL for Prisma's classic query engine:
//  - channel_binding=require (Neon's default) -> prefer: some engines
//    cannot negotiate channel binding and hard-fail on connect.
//  - connect_timeout=15: Prisma defaults to 5s; a Neon scale-to-zero
//    cold wake can exceed that on the first request after idle.
//  - Deliberately NOT added: pgbouncer=true. Neon runs PgBouncer >=1.22
//    with protocol-level prepared-statement support, and Prisma's v6
//    docs recommend NOT setting it with PgBouncer >=1.21.
function normalizePrismaUrl(url: string): string {
  let u = url.replace(/([?&])channel_binding=require\b/g, "$1channel_binding=prefer")
  if (!/(^|[?&])connect_timeout=/.test(u)) {
    u += (u.includes("?") ? "&" : "?") + "connect_timeout=15"
  }
  return u
}

// Resolve the effective DATABASE_URL for BOTH generated clients
// (each reads env("DATABASE_URL") at construction).
function resolveDatabaseUrl(): string {
  // Neon's Vercel integration injects DATABASE_URL (pooled, PgBouncer).
  // The legacy POSTGRES_PRISMA_URL is honoured only as a fallback.
  const pgUrl = isPostgresUrl(process.env.DATABASE_URL)
    ? process.env.DATABASE_URL
    : isPostgresUrl(process.env.POSTGRES_PRISMA_URL)
      ? process.env.POSTGRES_PRISMA_URL
      : undefined

  if (pgUrl) {
    const url = normalizePrismaUrl(pgUrl)
    process.env.DATABASE_URL = url
    return url
  }

  // SQLite fallback: on Vercel serverless the filesystem is
  // read-only EXCEPT /tmp, so SQLite must live there.
  let url = process.env.DATABASE_URL
  if (!url || url.includes('file:/home/z/') || url === 'file:./dev.db') {
    url = 'file:/tmp/hairlab.db'
    process.env.DATABASE_URL = url
  }
  return url
}

export function usingPostgres(): boolean {
  return (
    isPostgresUrl(process.env.POSTGRES_PRISMA_URL) ||
    isPostgresUrl(process.env.DATABASE_URL)
  )
}

const RESOLVED_URL = resolveDatabaseUrl()
const PG_MODE = isPostgresUrl(RESOLVED_URL)

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined
  __prismaSchemaReady?: boolean
}

function createClient(): PrismaClient {
  if (PG_MODE) {
    // The generated postgres client exposes the exact same model API
    // as the sqlite client (identical schemas) — cast keeps every
    // call site in the codebase unchanged.
    return new PgPrismaClient({
      log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
    }) as unknown as PrismaClient
  }
  return new PrismaClient({
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  })
}

export const db = globalForPrisma.prisma ?? createClient()

if (process.env.NODE_ENV !== 'production') globalForPrisma.prisma = db

// ─────────────────────────────────────────────────────────────────
// Idempotent schema creation (runs once per serverless instance).
// Mirrors prisma/schema.prisma (sqlite) and prisma/schema-postgres
// .prisma (postgres) — kept in sync manually.
// ─────────────────────────────────────────────────────────────────

async function ensureSchema(client: PrismaClient) {
  if (globalForPrisma.__prismaSchemaReady) return
  if (PG_MODE) await ensurePostgresSchema(client)
  else await ensureSqliteSchema(client)
}

async function ensureSqliteSchema(client: PrismaClient) {
  try {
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
      "updatedAt" DATETIME NOT NULL
    )`
    await client.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS "Rating_slug_device_key" ON "Rating"("productSlug", "deviceId")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Customer" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "email" TEXT NOT NULL,
      "name" TEXT NOT NULL DEFAULT '',
      "phone" TEXT NOT NULL DEFAULT '',
      "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" DATETIME NOT NULL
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

async function ensurePostgresSchema(client: PrismaClient) {
  try {
    // NOTE: no FK from OrderItem.productId → Product on purpose: the
    // catalog lives in src/lib/products.ts (committed to git), not in
    // this table, so an FK would reject every order insert.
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
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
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
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE INDEX IF NOT EXISTS "Order_createdAt_idx" ON "Order"("createdAt")`
    await client.$executeRaw`CREATE INDEX IF NOT EXISTS "Order_customerPhone_idx" ON "Order"("customerPhone")`
    await client.$executeRaw`CREATE INDEX IF NOT EXISTS "Order_razorpayOrderId_idx" ON "Order"("razorpayOrderId")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "OrderItem" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "orderId" TEXT NOT NULL,
      "productId" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "price" INTEGER NOT NULL,
      "quantity" INTEGER NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("orderId") REFERENCES "Order"("id") ON DELETE CASCADE
    )`
    await client.$executeRaw`CREATE INDEX IF NOT EXISTS "OrderItem_orderId_idx" ON "OrderItem"("orderId")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Otp" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "email" TEXT NOT NULL,
      "code" TEXT NOT NULL,
      "attempts" INTEGER NOT NULL DEFAULT 0,
      "verified" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "expiresAt" TIMESTAMP(3) NOT NULL,
      "lastFailedAt" TIMESTAMP(3)
    )`
    await client.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS "Otp_email_key" ON "Otp"("email")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Setting" (
      "key" TEXT PRIMARY KEY NOT NULL,
      "value" TEXT NOT NULL,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Review" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "productSlug" TEXT NOT NULL,
      "name" TEXT NOT NULL,
      "rating" INTEGER NOT NULL,
      "text" TEXT,
      "verified" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Rating" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "productSlug" TEXT NOT NULL,
      "rating" INTEGER NOT NULL,
      "deviceId" TEXT NOT NULL,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE UNIQUE INDEX IF NOT EXISTS "Rating_productSlug_deviceId_key" ON "Rating"("productSlug", "deviceId")`
    await client.$executeRaw`CREATE INDEX IF NOT EXISTS "Rating_productSlug_idx" ON "Rating"("productSlug")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "Customer" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "email" TEXT NOT NULL,
      "name" TEXT NOT NULL DEFAULT '',
      "phone" TEXT NOT NULL DEFAULT '',
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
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
      "isDefault" BOOLEAN NOT NULL DEFAULT false,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY ("customerId") REFERENCES "Customer"("id") ON DELETE CASCADE
    )`
    await client.$executeRaw`CREATE INDEX IF NOT EXISTS "Address_customerId_idx" ON "Address"("customerId")`
    await client.$executeRaw`CREATE TABLE IF NOT EXISTS "NotificationLog" (
      "id" TEXT PRIMARY KEY NOT NULL,
      "orderId" TEXT,
      "channel" TEXT NOT NULL,
      "event" TEXT NOT NULL,
      "recipient" TEXT NOT NULL,
      "sent" BOOLEAN NOT NULL DEFAULT false,
      "error" TEXT,
      "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
    )`
    await client.$executeRaw`CREATE INDEX IF NOT EXISTS "NotificationLog_createdAt_idx" ON "NotificationLog"("createdAt")`
    globalForPrisma.__prismaSchemaReady = true
    console.log('🗄️  Durable Postgres storage active (orders, ratings, customers persist).')
  } catch (e) {
    // Don't cache the failure — the next request retries (transient
    // connection blips self-heal). Queries may still succeed if the
    // tables already exist.
    console.error('❌ Postgres schema check failed (will retry):', e)
  }
}

// Ensure schema exists before any query.
export async function getDb(): Promise<PrismaClient> {
  await ensureSchema(db)
  return db
}
