import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { KEEPALIVE_READS, isCronAuthorized, keepAliveTargets, pingProject } from "./keepalive";

const root = join(__dirname, "..", "..");

describe("keepAliveTargets", () => {
  it("lists production and demo when both are configured", () => {
    const t = keepAliveTargets({
      NEXT_PUBLIC_SUPABASE_URL: "https://p.supabase.co",
      NEXT_PUBLIC_SUPABASE_ANON_KEY: "pk",
      NEXT_PUBLIC_SUPABASE_DEMO_URL: "https://d.supabase.co",
      NEXT_PUBLIC_SUPABASE_DEMO_ANON_KEY: "dk",
    });
    expect(t.map((x) => x.name)).toEqual(["production", "demo"]);
  });

  it("skips a project whose url or key is missing", () => {
    const t = keepAliveTargets({ NEXT_PUBLIC_SUPABASE_URL: "https://p.supabase.co", NEXT_PUBLIC_SUPABASE_DEMO_URL: "https://d.supabase.co" });
    expect(t).toEqual([]);
  });
});

describe("isCronAuthorized", () => {
  it("is open when no CRON_SECRET is set", () => {
    expect(isCronAuthorized(null, undefined)).toBe(true);
  });
  it("requires the exact bearer token when a secret is set", () => {
    expect(isCronAuthorized("Bearer s3cret", "s3cret")).toBe(true);
    expect(isCronAuthorized("Bearer wrong", "s3cret")).toBe(false);
    expect(isCronAuthorized(null, "s3cret")).toBe(false);
  });
});

describe("pingProject", () => {
  const target = { name: "production" as const, url: "https://p.supabase.co/", anonKey: "pk" };

  it("runs several anon reads, one request each", async () => {
    const f = vi.fn().mockImplementation(async () => new Response("[]", { status: 200 }));
    const r = await pingProject(target, f as unknown as typeof fetch);
    expect(r).toMatchObject({ name: "production", ok: true, status: 200 });
    expect(typeof r.ms).toBe("number");
    // Supabase wants "a few requests each day": one read was not enough.
    expect(f).toHaveBeenCalledTimes(KEEPALIVE_READS.length);
    expect(KEEPALIVE_READS.length).toBeGreaterThanOrEqual(3);
    expect(f.mock.calls[0][0]).toBe("https://p.supabase.co/rest/v1/events?select=id&limit=1");
    expect(f.mock.calls[0][1].headers.apikey).toBe("pk");
  });

  it("reports the first failing status", async () => {
    let n = 0;
    const f = vi.fn().mockImplementation(async () => new Response("[]", { status: ++n === 2 ? 404 : 200 }));
    const r = await pingProject(target, f as unknown as typeof fetch);
    expect(r).toMatchObject({ name: "production", ok: false, status: 404 });
  });

  it("reports a network failure instead of throwing", async () => {
    const f = vi.fn().mockRejectedValue(new TypeError("fetch failed"));
    const r = await pingProject(target, f as unknown as typeof fetch);
    expect(r).toMatchObject({ ok: false, status: 0, error: "fetch failed" });
  });

  it("reads every body so the connection is reused", async () => {
    const bodies: Response[] = [];
    const f = vi.fn().mockImplementation(async () => {
      const res = new Response("[]", { status: 200 });
      bodies.push(res);
      return res;
    });
    await pingProject(target, f as unknown as typeof fetch);
    expect(bodies.every((b) => b.bodyUsed)).toBe(true);
  });
});

describe("wiring", () => {
  it("vercel.json schedules the route every day", () => {
    const cfg = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
    const cron = cfg.crons.find((c: { path: string }) => c.path === "/api/cron/keepalive");
    expect(cron).toBeDefined();
    // Every 5 days was NOT enough: both projects paused on 2026-12-08 with it.
    const [, , dom, month, dow] = cron.schedule.split(" ");
    expect([dom, month, dow]).toEqual(["*", "*", "*"]);
  });

  it("functions run in Singapore, next to the database", () => {
    // Both Supabase projects live in ap-southeast-1. On the default region
    // (iad1, US East) every query crossed the Pacific, ~220 ms per round trip,
    // and one page makes several in a row. sin1 is the same AWS region.
    const cfg = JSON.parse(readFileSync(join(root, "vercel.json"), "utf8"));
    expect(cfg.regions).toEqual(["sin1"]);
  });

  it("proxy.ts lets the cron through by name", () => {
    expect(readFileSync(join(root, "proxy.ts"), "utf8")).toContain('path === "/api/cron/keepalive"');
  });
});
