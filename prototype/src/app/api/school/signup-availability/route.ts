import { NextRequest, NextResponse } from "next/server";

import { readClosedSignupSlots } from "@/lib/signup-availability-server";
import { computeCapacityClosedSignupSlots } from "@/lib/batch-splitting-server";
import { currentTenantId, setTenantScope } from "@/lib/tenant/context";
import { resolveTenantId } from "@/lib/tenant/resolve";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    setTenantScope(await resolveTenantId(request));
    const tenantId = currentTenantId();
    if (!tenantId) {
      return NextResponse.json({ error: "No school is configured for this signup" }, { status: 400 });
    }
    // Manually-closed slots PLUS any Set A/Set B split cohort already at
    // capacity (see lib/batch-splitting-server.ts) — merged so the form's
    // dropdown and its "suggest the next open batch" logic treat both the
    // same way, with no changes of their own.
    const [closedSlots, capacityClosedSlots] = await Promise.all([
      readClosedSignupSlots(tenantId),
      computeCapacityClosedSignupSlots(tenantId),
    ]);
    return NextResponse.json({ closedSlots: [...closedSlots, ...capacityClosedSlots] });
  } catch (error) {
    console.error("Failed to load public signup availability:", error);
    return NextResponse.json({ error: "Unable to load signup availability" }, { status: 500 });
  }
}
