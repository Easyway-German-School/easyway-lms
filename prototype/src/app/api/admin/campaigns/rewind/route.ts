import { NextResponse } from "next/server";
import { requireCapability } from "@/lib/admin-roles";
import { prisma } from "@/lib/prisma";
import type { RewindData } from "@/lib/rewind";

export const dynamic = "force-dynamic";

/** Enough to see the whole campaign's shape without the query growing unbounded. */
const SCAN_LIMIT = 2000;

/**
 * THE REWIND CAMPAIGN, FROM THE OFFICE'S SIDE.
 *
 * Who reached their card, who actually posted it, and what their card
 * actually said — gated on `growth`, the same capability that owns the
 * sales/marketing pipeline this campaign feeds. One row per person, built
 * from every RewindEvent they have: the most recent share (or, if they
 * never shared, the most recent generation) is what gets shown as "their
 * card" — see the RewindEvent model doc for why that is a frozen snapshot
 * rather than a live recomputation.
 */
export async function GET() {
  const gate = await requireCapability("growth");
  if (!gate.ok) return gate.response;

  const events = await prisma.rewindEvent.findMany({
    where: gate.session.user.tenantId ? { tenantId: gate.session.user.tenantId } : {},
    orderBy: { createdAt: "desc" },
    take: SCAN_LIMIT,
    select: {
      id: true,
      userId: true,
      role: true,
      kind: true,
      method: true,
      snapshot: true,
      createdAt: true,
      user: { select: { name: true, email: true } },
    },
  });

  type Row = {
    userId: string;
    name: string;
    role: string;
    generatedAt: string | null;
    shareCount: number;
    lastSharedAt: string | null;
    lastSharedMethod: string | null;
    card: RewindData | null;
  };

  const byUser = new Map<string, Row>();
  // Oldest first within each user, so the LAST write below is their most recent.
  for (const event of [...events].reverse()) {
    const row = byUser.get(event.userId) ?? {
      userId: event.userId,
      name: event.user.name ?? event.user.email ?? "Unknown",
      role: event.role,
      generatedAt: null,
      shareCount: 0,
      lastSharedAt: null,
      lastSharedMethod: null,
      card: null,
    };
    if (event.kind === "generated") {
      row.generatedAt = event.createdAt.toISOString();
      if (!row.card) row.card = event.snapshot as RewindData;
    } else {
      row.shareCount += 1;
      row.lastSharedAt = event.createdAt.toISOString();
      row.lastSharedMethod = event.method;
      row.card = event.snapshot as RewindData; // a share snapshot wins — it's what actually went out
    }
    byUser.set(event.userId, row);
  }

  const people = [...byUser.values()].sort((a, b) => {
    // Shared first (most recent share), then generated-only (most recent generation).
    const aKey = a.lastSharedAt ?? a.generatedAt ?? "";
    const bKey = b.lastSharedAt ?? b.generatedAt ?? "";
    return bKey.localeCompare(aKey);
  });

  return NextResponse.json({
    totals: {
      generated: people.length,
      shared: people.filter((p) => p.shareCount > 0).length,
      totalShares: people.reduce((sum, p) => sum + p.shareCount, 0),
    },
    people,
  });
}
