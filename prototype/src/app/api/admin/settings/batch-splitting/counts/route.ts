import { NextRequest, NextResponse } from "next/server";

import { requireCapability } from "@/lib/admin-roles";
import { resolveSettingsTenantId } from "@/lib/intake-server";
import { prisma } from "@/lib/prisma";
import { monthNameToIndex, MONTH_NAMES } from "@/lib/batch";
import { TIME_SLOTS } from "@/lib/class-times";
import { OFFERED_LEVELS } from "@/lib/levels";
import { isSplittingEnabledFor, SET_CAPACITIES } from "@/lib/batch-splitting";
import { countCohortSets, readBatchSplitOverrides, readBranchSplitDefaults } from "@/lib/batch-splitting-server";

export const dynamic = "force-dynamic";

/** Live Set A / Set B counts for one cohort the office is looking at in the split control — read-only, so no capacity to leak outside admin. */
export async function GET(request: NextRequest) {
  const gate = await requireCapability("staff");
  if (!gate.ok) return gate.response;

  try {
    const tenantId = await resolveSettingsTenantId(gate.session.user.tenantId);
    if (!tenantId) {
      return NextResponse.json({ error: "No school is configured for this account" }, { status: 400 });
    }

    const params = request.nextUrl.searchParams;
    const batch = params.get("batch") ?? "";
    const year = Number(params.get("year"));
    const level = (params.get("level") ?? "").toUpperCase();
    const sessionSlot = params.get("sessionSlot") ?? "";
    const branchId = params.get("branchId") ?? "";

    if (
      monthNameToIndex(batch) === null ||
      !Number.isInteger(year) ||
      !(OFFERED_LEVELS as readonly string[]).includes(level) ||
      !(TIME_SLOTS as readonly string[]).includes(sessionSlot) ||
      !branchId
    ) {
      return NextResponse.json({ error: "Provide a valid batch, year, level, session, and branch." }, { status: 400 });
    }

    const branch = await prisma.branch.findUnique({ where: { id: branchId }, select: { id: true, name: true } });
    if (!branch) {
      return NextResponse.json({ error: "Branch not found" }, { status: 404 });
    }

    const normalizedBatch = MONTH_NAMES[monthNameToIndex(batch)!];
    const selection = { batch: normalizedBatch, year, level, sessionSlot, branch: branch.name, branchId: branch.id };

    const [defaults, overrides, counts] = await Promise.all([
      readBranchSplitDefaults(tenantId),
      readBatchSplitOverrides(tenantId),
      countCohortSets(tenantId, selection),
    ]);

    return NextResponse.json({
      splitting: isSplittingEnabledFor(defaults, overrides, selection),
      counts,
      tiers: SET_CAPACITIES,
    });
  } catch (error) {
    console.error("Failed to load batch-splitting counts:", error);
    return NextResponse.json({ error: "Unable to load cohort counts" }, { status: 500 });
  }
}
