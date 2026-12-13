import { spawnSync } from "node:child_process";
import { lookup } from "node:dns/promises";
import { appendFileSync, readFileSync } from "node:fs";

// Vercel must apply Prisma migrations before exposing a build that expects
// them. Local builds stay read-only — a developer without production
// database credentials should still be able to `npm run build` without it
// trying (and failing) to reach a real database. Mirrors the EasyWay LMS's
// own scripts/vercel-migrate.mjs for the same reason.
if (!process.env.VERCEL) {
  process.exit(0);
}

// `prisma migrate deploy` uses the Rust schema engine, which does not honour
// Node's DNS result order and does not fall back from an unreachable IPv6
// address. Pinning each database hostname to its A record in /etc/hosts
// makes that engine connect over IPv4 while still presenting the real
// hostname for TLS. Runtime queries do not use this — see lib/prisma.ts.
async function pinIpv4(rawUrl) {
  if (!rawUrl) return;
  let hostname;
  try {
    hostname = new URL(rawUrl).hostname;
  } catch {
    return;
  }
  if (!hostname) return;
  try {
    const { address } = await lookup(hostname, { family: 4 });
    const hostsPath = "/etc/hosts";
    const existing = readFileSync(hostsPath, "utf8");
    if (existing.split(/\s+/).includes(hostname)) return;
    appendFileSync(hostsPath, `\n${address} ${hostname}\n`);
    console.log(`Pinned ${hostname} to IPv4 for the migration engine`);
  } catch (error) {
    console.warn(`Could not pin ${hostname} to IPv4: ${error instanceof Error ? error.message : error}`);
  }
}

await pinIpv4(process.env.DIRECT_DATABASE_URL);
await pinIpv4(process.env.DATABASE_URL);

// `npm run db:migrate` calls `prisma migrate deploy` through the
// package.json script, matching the pattern the EasyWay LMS's own
// scripts/vercel-migrate.mjs already runs in production. `shell: true` is
// required on Windows for spawnSync to run a .cmd file at all (a documented
// Node.js constraint, not a workaround) — without it this errors with EINVAL
// before ever reaching Prisma. Harmless on Vercel's Linux runtime, where it
// just runs the command through /bin/sh.
const npm = process.platform === "win32" ? "npm.cmd" : "npm";
const result = spawnSync(npm, ["run", "db:migrate"], {
  stdio: "inherit",
  env: process.env,
  shell: true,
});

if (result.error) {
  console.error("Could not start Prisma migration deployment:", result.error.message);
  process.exit(1);
}

process.exit(result.status ?? 1);
