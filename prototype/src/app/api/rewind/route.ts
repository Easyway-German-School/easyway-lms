import { NextResponse } from "next/server";
import { requireAuthSession } from "@/lib/auth";
import { getRewindData } from "@/lib/rewind";

export async function GET() {
  const session = await requireAuthSession();
  const userId = session?.user?.id;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const role = session.user.role === "lecturer" ? "tutor" : "student";
  const data = await getRewindData(userId as string, role);
  if (!data) return NextResponse.json({ error: "No rewind yet" }, { status: 404 });

  return NextResponse.json({ data });
}
