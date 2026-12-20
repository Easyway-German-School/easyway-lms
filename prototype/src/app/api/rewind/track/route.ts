import { NextRequest, NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { currentTenantId } from "@/lib/tenant/context";
import { getRewindData } from "@/lib/rewind";
import { KIND, notify } from "@/lib/notify";

export const dynamic = "force-dynamic";

/**
 * Records that this person reached their Rewind card ("generated") or
 * actually shared it ("shared") — see prisma schema's RewindEvent for why
 * the snapshot is frozen rather than a live pointer.
 *
 * Recomputes the card server-side rather than trusting whatever the client
 * sends: the whole reason this exists is for the office to see "did this
 * figure really happen", and a client payload would let the one thing worth
 * recording be whatever the browser felt like posting.
 */
export async function POST(request: NextRequest) {
  const session = await requireAuthSession();
  if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const body = await request.json().catch(() => null);
  const kind = body?.kind === "shared" ? "shared" : body?.kind === "generated" ? "generated" : null;
  if (!kind) return NextResponse.json({ error: "Bad request" }, { status: 400 });
  const validMethods = ["native", "copy", "image", "download"];
  const method = kind === "shared" && validMethods.includes(body?.method) ? body.method : null;

  const role = session.user.role === "lecturer" ? "tutor" : "student";

  try {
    const data = await getRewindData(session.user.id, role);
    if (!data) return NextResponse.json({ error: "Not ready" }, { status: 404 });

    // "Generated" is reached on every visit (there is no persisted unlock
    // state, by design) — one row per person per day is plenty to see who
    // reached their card without a row per reload.
    if (kind === "generated") {
      const since = new Date();
      since.setHours(0, 0, 0, 0);
      const already = await prisma.rewindEvent.findFirst({
        where: { userId: session.user.id, kind: "generated", createdAt: { gte: since } },
        select: { id: true },
      });
      if (already) return NextResponse.json({ ok: true, deduped: true });
    }

    await prisma.rewindEvent.create({
      data: {
        userId: session.user.id,
        tenantId: currentTenantId(),
        role,
        kind,
        method,
        snapshot: data as object,
      },
    });

    if (kind === "shared") {
      void notify({
        to: { audience: "admin", capability: "growth" },
        kind: KIND.rewindShared,
        severity: "success",
        title: "Someone just shared their Rewind",
        message: `${data.name ?? "A " + role} shared their EasyWay Rewind card${method ? ` (${method})` : ""}.`,
        link: "/admin/campaigns/rewind",
        dedupeKey: `rewind-shared:${session.user.id}:${new Date().toISOString().slice(0, 10)}`,
        push: false,
      }).catch((error) => console.warn("[rewind/track] admin notify failed:", error));
    }

    return NextResponse.json({ ok: true });
  } catch (error) {
    console.warn("[rewind/track] could not record event:", error);
    return NextResponse.json({ error: "Unavailable" }, { status: 503 });
  }
}
