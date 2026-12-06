import { NextRequest, NextResponse } from "next/server";
import { notify, type NotificationKind, type Severity } from "@/lib/notify";

/**
 * The ONLY reason this route exists: incidents.ts is reachable from
 * instrumentation.ts (onRequestError), which Next also compiles for the edge
 * runtime. A direct `import("@/lib/notify")` from there drags in push.ts ->
 * web-push -> Node builtins (http, crypto) that `next dev --webpack` tries to
 * resolve for that shared edge-constrained bundle and fails on — 500s on
 * EVERY request until restart. See project-dev-server-webpack-push-bundling-bug
 * in memory for the full trace.
 *
 * A `fetch()` to a plain API route breaks the webpack module graph at that
 * point instead of asking the bundler to resolve it — the same shape Next's
 * own docs use for onRequestError examples. Internal-only: same secret the
 * cron routes already gate on, so this never becomes an open notification relay.
 */
export async function POST(request: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || request.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "Bad request" }, { status: 400 });
  }

  const { to, kind, severity, title, message, link, dedupeKey, push, email } = body as {
    to: unknown;
    kind: string;
    severity: Severity;
    title: string;
    message: string;
    link?: string;
    dedupeKey?: string;
    push?: boolean;
    email?: boolean;
  };

  try {
    await notify({
      to: to as Parameters<typeof notify>[0]["to"],
      kind: kind as NotificationKind,
      severity,
      title,
      message,
      link,
      dedupeKey,
      push,
      email,
    } as Parameters<typeof notify>[0]);
    return NextResponse.json({ ok: true });
  } catch (error) {
    // Best-effort, same as the direct call this replaces: a failed admin ping
    // must never surface as a bigger error than the incident it was about.
    console.warn("[mission-control-notify] failed:", error instanceof Error ? error.message : error);
    return NextResponse.json({ ok: false });
  }
}
