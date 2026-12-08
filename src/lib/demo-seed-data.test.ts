import { describe, expect, it } from "vitest";
import { DEMO_EVENT_ID, DEMO_HARI_H, DEMO_TABLES, buildDemoSeed, demoClock } from "./demo-seed-data";
import { effectiveStatus } from "./format";

// A fixed "now" so the assertions are about the RELATIONSHIP between dates,
// and a second one months later to prove nothing is pinned to a calendar.
const NOW_A = new Date("2026-11-25T03:00:00Z");
const NOW_B = new Date("2027-04-10T16:30:00Z");

const build = (now: Date) => {
  const { day, ago } = demoClock(now);
  return { seed: buildDemoSeed(day, ago), day };
};

describe("demo seed", () => {
  it("fills every menu table", () => {
    const { seed } = build(NOW_A);
    for (const t of DEMO_TABLES) expect(seed[t].length, t).toBeGreaterThan(0);
  });

  it.each([NOW_A, NOW_B])("puts Hari-H two weeks ahead of the build day (%s)", (now) => {
    const { seed, day } = build(now);
    const ev = seed.events.find((e) => e.id === DEMO_EVENT_ID)!;
    expect(ev.event_date).toBe(day(DEMO_HARI_H));
    expect(ev.status).toBe("active");
  });

  it.each([NOW_A, NOW_B])("leaves exactly one task overdue, whenever it is built (%s)", (now) => {
    const { seed, day } = build(now);
    const today = new Date(`${day(0)}T12:00:00`);
    const overtime = seed.tasks.filter(
      (t) => effectiveStatus(t.status as string, t.end_date as string, today) === "overtime",
    );
    expect(overtime.map((t) => t.title)).toEqual(["Plotting pasangan FGD"]);
  });

  it("has a mix of statuses on the active edition", () => {
    const { seed } = build(NOW_A);
    const statuses = new Set(seed.tasks.filter((t) => t.event_id === DEMO_EVENT_ID).map((t) => t.status));
    expect([...statuses].sort()).toEqual(["done", "ongoing", "todo"]);
  });

  it("only references ids that exist", () => {
    const { seed } = build(NOW_A);
    const ids = (t: keyof typeof seed) => new Set(seed[t].map((r) => r.id));
    const tasks = ids("tasks"), links = ids("links"), prospects = ids("prospects"),
      plans = ids("budget_plans"), fgd = ids("fgd_plans"), subjects = ids("compare_subjects"),
      broadcasts = ids("broadcasts"), comments = ids("task_comments"), events = ids("events");
    for (const r of seed.task_links) { expect(tasks.has(r.task_id)).toBe(true); expect(links.has(r.link_id)).toBe(true); }
    for (const r of seed.task_refs) { expect(tasks.has(r.task_id)).toBe(true); expect(links.has(r.link_id)).toBe(true); }
    for (const r of seed.task_comments) {
      expect(tasks.has(r.task_id)).toBe(true);
      if (r.parent_id) { expect(comments.has(r.parent_id)).toBe(true); expect(r.resolved).toBe(false); }
    }
    for (const r of seed.prospect_links) { expect(prospects.has(r.prospect_id)).toBe(true); if (r.link_id) expect(links.has(r.link_id)).toBe(true); }
    for (const r of seed.budget_items) expect(plans.has(r.plan_id)).toBe(true);
    for (const r of seed.fgd_rows) expect(fgd.has(r.plan_id)).toBe(true);
    for (const r of seed.compare_entries) expect(subjects.has(r.subject_id)).toBe(true);
    for (const r of seed.broadcast_recipients) expect(broadcasts.has(r.broadcast_id)).toBe(true);
    for (const t of ["divisions", "members", "tasks", "rundown", "job_harih", "teams", "links", "prospects", "budget_plans"] as const)
      for (const r of seed[t]) expect(events.has(r.event_id), t).toBe(true);
  });

  it("keeps one primary RAB and one primary prospect per edition", () => {
    const { seed } = build(NOW_A);
    for (const t of ["budget_plans", "prospects"] as const) {
      const per: Record<string, number> = {};
      for (const r of seed[t]) if (r.is_primary) per[r.event_id as string] = (per[r.event_id as string] ?? 0) + 1;
      expect(Object.values(per).every((n) => n === 1), t).toBe(true);
    }
  });

  it("opens Compare: more than one association accepted", () => {
    const { seed } = build(NOW_A);
    const accepted = seed.prospects.filter((p) => p.event_id === DEMO_EVENT_ID && p.their_response === "DITERIMA");
    expect(accepted.length).toBeGreaterThan(1);
  });

  it("numbers tasks per division within each edition", () => {
    const { seed } = build(NOW_A);
    const seen = new Set<string>();
    for (const t of seed.tasks) {
      const key = `${t.event_id}/${t.division}/${t.no}`;
      expect(seen.has(key), key).toBe(false);
      seen.add(key);
    }
  });

  it("builds the calendar day in Jakarta, not UTC", () => {
    // 2026-11-25 20:00 UTC is already 2026-11-26 03:00 WIB.
    expect(demoClock(new Date("2026-11-25T20:00:00Z")).day(0)).toBe("2026-11-26");
  });
});
