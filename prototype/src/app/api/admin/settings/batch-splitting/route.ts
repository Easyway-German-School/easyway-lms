import { NextResponse } from "next/server";

import { requireCapability } from "@/lib/admin-roles";
import { resolveSettingsTenantId } from "@/lib/intake-server";
import {
  BATCH_SPLIT_OVERRIDES_KEY,
  BRANCH_SPLIT_DEFAULTS_KEY,
  validateBatchSplitOverrides,
  validateBranchSplitDefaults,
} from "@/lib/batch-splitting";
import {
  readBatchSplitOverrides,
  readBranchSplitDefaults,
  writeBatchSplitOverrides,
  writeBranchSplitDefaults,
} from "@/lib/batch-splitting-server";

export const dynamic = "force-dynamic";

export async function GET() {
  const gate = await requireCapability("staff");
  if (!gate.ok) return gate.response;

  try {
    const tenantId = await resolveSettingsTenantId(gate.session.user.tenantId);
    if (!tenantId) {
      return NextResponse.json({ error: "No school is configured for this account" }, { status: 400 });
    }
    const [branchDefaults, overrides] = await Promise.all([
      readBranchSplitDefaults(tenantId),
      readBatchSplitOverrides(tenantId),
    ]);
    return NextResponse.json({ branchDefaults, overrides });
  } catch (error) {
    console.error("Failed to load batch-splitting settings:", error);
    return NextResponse.json({ error: "Unable to load batch splitting settings" }, { status: 500 });
  }
}

/**
 * Either half can be saved on its own — the branch-default grid and the
 * per-cohort override list are two different controls in the admin UI, and
 * requiring both on every save would make one overwrite the other's most
 * recent edit if the two requests ever interleaved.
 */
export async function POST(request: Request) {
  const gate = await requireCapability("staff");
  if (!gate.ok) return gate.response;

  try {
    const tenantId = await resolveSettingsTenantId(gate.session.user.tenantId);
    if (!tenantId) {
      return NextResponse.json({ error: "No school is configured for this account" }, { status: 400 });
    }
    const body = (await request.json().catch(() => null)) as
      | { branchDefaults?: unknown; overrides?: unknown }
      | null;

    if (body?.branchDefaults === undefined && body?.overrides === undefined) {
      return NextResponse.json({ error: "Provide branchDefaults and/or overrides to save." }, { status: 400 });
    }

    if (body.branchDefaults !== undefined) {
      const branchDefaults = validateBranchSplitDefaults(body.branchDefaults);
      if (!branchDefaults) {
        return NextResponse.json({ error: "Branch defaults must map a branch name to true or false." }, { status: 400 });
      }
      await writeBranchSplitDefaults(tenantId, branchDefaults);
    }

    if (body.overrides !== undefined) {
      const overrides = validateBatchSplitOverrides(body.overrides);
      if (!overrides) {
        return NextResponse.json(
          { error: "Provide valid overrides with a branch, batch, year, level, session, and on/off." },
          { status: 400 },
        );
      }
      await writeBatchSplitOverrides(tenantId, overrides);
    }

    const [branchDefaults, overrides] = await Promise.all([
      readBranchSplitDefaults(tenantId),
      readBatchSplitOverrides(tenantId),
    ]);
    return NextResponse.json({
      success: true,
      branchDefaults,
      overrides,
      settingKeys: { branchDefaults: BRANCH_SPLIT_DEFAULTS_KEY, overrides: BATCH_SPLIT_OVERRIDES_KEY },
    });
  } catch (error) {
    console.error("Failed to save batch-splitting settings:", error);
    return NextResponse.json({ error: "Unable to save batch splitting settings" }, { status: 500 });
  }
}
