import { NextResponse } from "next/server";
import { isCronAuthorized, keepAliveTargets, pingProject } from "@/lib/keepalive";

// Called by the Vercel Cron in vercel.json every day so the free-tier
// Supabase projects are never idle long enough to be paused. See
// src/lib/keepalive.ts for why this is safe without a service-role key.
export async function GET(request: Request) {
  if (!isCronAuthorized(request.headers.get("authorization"), process.env.CRON_SECRET)) {
    return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  }

  const results = await Promise.all(keepAliveTargets().map((t) => pingProject(t)));
  const ok = results.length > 0 && results.every((r) => r.ok);
  if (!ok) console.error("[keepalive] ping failed", results);

  // `region` is where this function ran (VERCEL_REGION), so the response
  // shows whether it really sits next to the database (sin1, see vercel.json).
  // 500 on failure so the run shows as failed in the Vercel Cron log.
  return NextResponse.json(
    { ok, at: new Date().toISOString(), region: process.env.VERCEL_REGION ?? "local", results },
    { status: ok ? 200 : 500 },
  );
}
