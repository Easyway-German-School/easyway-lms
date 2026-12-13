import dns from "node:dns";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

/**
 * Neon publishes A and AAAA records for the same host. Vercel serverless
 * functions have no IPv6 route, and Prisma's Rust engine tries an AAAA
 * address and then stops — the public error is "Can't reach database
 * server", which takes down sittings and admin login together. node-postgres
 * uses Node's resolver, so forcing IPv4 first makes the same hostname
 * connect over the address family that actually works. TLS still uses the
 * hostname (SNI), not the raw IP.
 */
dns.setDefaultResultOrder("ipv4first");

/**
 * Standard Next.js dev-mode singleton — without it, every hot-reload opens a
 * fresh pool of connections against Neon until it refuses new ones.
 */
const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient; pool?: Pool };

/**
 * node-postgres 8 treats `sslmode=require` as `verify-full`. The URL this
 * app already ships is the libpq meaning (encrypt, don't refuse the Neon
 * cert). `uselibpqcompat=true` keeps that meaning so the driver swap does
 * not turn a working connection string into a certificate error.
 */
function connectionStringForNode(raw: string): string {
  if (/(?:^|[?&])uselibpqcompat=true(?:&|$)/.test(raw)) return raw;
  return `${raw}${raw.includes("?") ? "&" : "?"}uselibpqcompat=true`;
}

function createClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  // `next build` imports this module with no database configured (local
  // builds are read-only). A client with no adapter still typechecks and
  // only fails if something actually queries during the build.
  if (!connectionString) return new PrismaClient();

  const pool = globalForPrisma.pool ?? new Pool({
    connectionString: connectionStringForNode(connectionString),
    max: 1,
    connectionTimeoutMillis: 15_000,
  });
  if (process.env.NODE_ENV !== "production") globalForPrisma.pool = pool;
  return new PrismaClient({ adapter: new PrismaPg(pool) });
}

export const prisma = globalForPrisma.prisma ?? createClient();

if (process.env.NODE_ENV !== "production") globalForPrisma.prisma = prisma;
