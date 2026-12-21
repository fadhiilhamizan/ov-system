import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

// ============================================================
// proxy.ts: the session is refreshed HERE, prefetches included, because only
// the proxy can hand rotated cookies back to the browser. Prefetches never
// redirect.
// ============================================================

const getSession = vi.fn();
let refreshedCookies: { name: string; value: string; options?: object }[] = [];

vi.mock("@supabase/ssr", () => ({
  createServerClient: (_url: string, _key: string, opts: { cookies: { setAll: (c: typeof refreshedCookies) => void } }) => ({
    auth: {
      getSession: async () => {
        // A refresh writes the rotated tokens through setAll, like the real one.
        if (refreshedCookies.length) opts.cookies.setAll(refreshedCookies);
        return getSession();
      },
    },
  }),
}));

process.env.NEXT_PUBLIC_SUPABASE_URL = "https://p.supabase.co";
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "pk";
const { proxy } = await import("../proxy");

const PREFETCH = { "next-router-prefetch": "1" };
const req = (path: string, headers: Record<string, string> = {}) =>
  new NextRequest(new URL(path, "https://ov.test"), { headers });

beforeEach(() => {
  vi.clearAllMocks();
  refreshedCookies = [];
});

describe("proxy", () => {
  it("refreshes an expired session on a prefetch and returns the new cookie", async () => {
    refreshedCookies = [{ name: "sb-p-auth-token", value: "rotated" }];
    getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null });
    const res = await proxy(req("/tasks", PREFETCH));
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(res.cookies.get("sb-p-auth-token")?.value).toBe("rotated");
  });

  it("never redirects a prefetch, even with no session", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    const res = await proxy(req("/tasks", { "sec-purpose": "prefetch" }));
    expect(res.headers.get("location")).toBeNull();
  });

  it("still sends a signed-out page load to /login", async () => {
    getSession.mockResolvedValue({ data: { session: null }, error: null });
    const res = await proxy(req("/tasks"));
    expect(res.headers.get("location")).toBe("https://ov.test/login");
  });

  it("lets a signed-in page load through", async () => {
    getSession.mockResolvedValue({ data: { session: { user: { id: "u1" } } }, error: null });
    const res = await proxy(req("/tasks"));
    expect(res.headers.get("location")).toBeNull();
  });
});
