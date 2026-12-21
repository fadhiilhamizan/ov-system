// ============================================================
// Supabase keep-alive.
//
// Both Supabase projects (production and demo) are on the free tier, which
// PAUSES a project after about a week without activity. A paused project
// stops resolving at all, so the whole site looks down even though Vercel is
// fine. That happened on 2026-11-02 (demo) and 2026-11-25 (both).
//
// The Vercel Cron in vercel.json calls /api/cron/keepalive EVERY DAY, and
// that route runs a few tiny queries against each project here. It uses the
// PUBLIC anon key and reads through RLS like any visitor would: an anonymous
// caller gets zero rows back, but each query still runs on Postgres, and that
// is the activity Supabase counts. No service-role key, no data returned to
// the caller (see AGENTS.md, "Backups are manual only").
//
// Daily, and several reads, on purpose. v1.59.1 pinged once every 5 days with
// one query and both projects were paused again on 2026-12-08: Supabase's own
// guide says a free project needs "a few user requests to the database each
// day" over the week, not one request somewhere in it. Daily is also the most
// often a Vercel Hobby cron may run.
// ============================================================

/** The reads one ping makes. Tables that exist in BOTH projects' schemas. */
export const KEEPALIVE_READS = ["events", "divisions", "tasks", "faqs"] as const;

export interface KeepAliveTarget {
  name: "production" | "demo";
  url: string;
  anonKey: string;
}

export interface KeepAliveResult {
  name: KeepAliveTarget["name"];
  ok: boolean;
  status: number;
  /** Wall time of all the reads, in ms. Doubles as a latency probe: the reads
   *  run one after another, so this is roughly KEEPALIVE_READS.length round
   *  trips from the function's region to the database. */
  ms: number;
  error?: string;
}

/** The projects configured in this environment. A missing pair is skipped. */
export function keepAliveTargets(env: Record<string, string | undefined> = process.env): KeepAliveTarget[] {
  const out: KeepAliveTarget[] = [];
  if (env.NEXT_PUBLIC_SUPABASE_URL && env.NEXT_PUBLIC_SUPABASE_ANON_KEY) {
    out.push({ name: "production", url: env.NEXT_PUBLIC_SUPABASE_URL, anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY });
  }
  if (env.NEXT_PUBLIC_SUPABASE_DEMO_URL && env.NEXT_PUBLIC_SUPABASE_DEMO_ANON_KEY) {
    out.push({ name: "demo", url: env.NEXT_PUBLIC_SUPABASE_DEMO_URL, anonKey: env.NEXT_PUBLIC_SUPABASE_DEMO_ANON_KEY });
  }
  return out;
}

/**
 * Vercel sends `Authorization: Bearer <CRON_SECRET>` when that variable is set
 * on the project. When it is set we require it; when it is not, the route is
 * open, which is harmless: it runs the same query anyone can already run with
 * the public anon key, and it returns no data.
 */
export function isCronAuthorized(authHeader: string | null, secret: string | undefined): boolean {
  if (!secret) return true;
  return authHeader === `Bearer ${secret}`;
}

/**
 * A few minimal PostgREST reads, one after another (each is its own request,
 * which is what "a few requests" means to Supabase). Never throws: a failure
 * is reported, not raised. `status` is the first non-2xx answer, or 200.
 */
export async function pingProject(
  target: KeepAliveTarget,
  fetchImpl: typeof fetch = fetch,
): Promise<KeepAliveResult> {
  const base = target.url.replace(/\/+$/, "");
  const started = Date.now();
  let status = 200;
  try {
    for (const table of KEEPALIVE_READS) {
      const res = await fetchImpl(`${base}/rest/v1/${table}?select=id&limit=1`, {
        headers: { apikey: target.anonKey, Authorization: `Bearer ${target.anonKey}` },
        cache: "no-store",
        signal: AbortSignal.timeout(15_000),
      });
      // Drain the body. An unread body keeps its connection out of the pool,
      // so every following read paid a fresh TCP + TLS handshake.
      await res.arrayBuffer();
      if (!res.ok && status === 200) status = res.status;
    }
    return { name: target.name, ok: status === 200, status, ms: Date.now() - started };
  } catch (e) {
    return {
      name: target.name,
      ok: false,
      status: 0,
      ms: Date.now() - started,
      error: e instanceof Error ? e.message : String(e),
    };
  }
}
