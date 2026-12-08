"use server";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getCurrentUser } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { DEMO_COOKIE, demoActive } from "@/lib/demo";
import { DEMO_TABLES, buildDemoSeed, demoClock } from "@/lib/demo-seed-data";

type Result = { ok: true } | { ok: false; error: string };

/**
 * Reset the DEMO sandbox to its initial mockup data. Gated to demo mode - the
 * server Supabase client only points at the demo project when the ov_demo
 * cookie is set, and we double-check `demoActive` so this can never touch
 * production. Every table is wiped, including any editions the visitor
 * created, then `buildDemoSeed` is written back with its dates computed from
 * TODAY, so a reset always lands on a board where most work is on schedule
 * instead of one where everything has gone Overtime.
 */
export async function resetDemoDataAction(): Promise<Result> {
  const store = await cookies();
  if (!demoActive(store.get(DEMO_COOKIE)?.value)) {
    return { ok: false, error: "Reset hanya tersedia di Mode Demo." };
  }
  // Pengaturan is now readable by coordinator/staff/intern, so this destructive
  // action needs its own admin check - opening the page is not permission to
  // wipe it.
  if (!can.manageBackups(await getCurrentUser())) {
    return { ok: false, error: "Kamu tidak punya akses untuk ini." };
  }
  const sb = await createClient();
  const { day, ago } = demoClock();
  const seed = buildDemoSeed(day, ago);

  // 1) Wipe, children first (the reverse of the insert order). The demo DB
  //    holds only demo data, so "every row" is the right filter. `events` has a
  //    text id, the rest uuids; `not id is null` matches both.
  for (const table of [...DEMO_TABLES].reverse()) {
    const { error } = await sb.from(table).delete().not("id", "is", null);
    if (error) return { ok: false, error: `Gagal mengosongkan ${table}: ${error.message}` };
  }

  // 2) Re-seed, one multi-row insert per table, parents first. Every insert is
  //    checked: an ignored error (a column the demo project's schema hasn't
  //    caught up on, for instance) used to report a successful reset while
  //    quietly leaving the table empty.
  for (const table of DEMO_TABLES) {
    const rows = seed[table];
    if (!rows.length) continue;
    const { error } = await sb.from(table).insert(rows);
    // RLS still on = the demo project gained this table after its open-access
    // script last ran. Say how to fix it instead of only quoting Postgres.
    const hint = /row-level security/i.test(error?.message ?? "")
      ? " Jalankan ulang supabase/demo/demo-open-access.sql di project demo."
      : "";
    if (error) return { ok: false, error: `Gagal mengisi ${table}: ${error.message}.${hint}` };
  }

  revalidatePath("/", "layout");
  return { ok: true };
}
