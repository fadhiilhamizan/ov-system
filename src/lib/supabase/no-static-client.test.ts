import { describe, it, expect } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

// ============================================================
// supabase-js is the largest library the browser downloads. A static import
// of the browser client puts it on every page that reaches the importing
// file, and the shell (user menu) did exactly that, so all 16 menus carried it
// for a sign-out button (v1.63.0). Only the pages that use it from the first
// paint may import it statically; everything else goes through
// loadBrowserClient() in ./load-client.ts.
// ============================================================

const SRC = join(__dirname, "..", "..");
const ALLOWED = new Set([
  "app/login/page.tsx",
  "app/signup/page.tsx",
  "components/auth/google-button.tsx", // rendered only on login / signup
  "components/share/share-landing.tsx", // /s/... signs in anonymously on arrival
  "lib/supabase/load-client.ts",
]);
const STATIC_IMPORT = /^\s*import\s[^;]*?from\s+["'](?:@\/lib\/supabase\/client|\.\/client|\.\.\/supabase\/client)["']/m;

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return files(p);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [p] : [];
  });
}

describe("browser Supabase client", () => {
  it("is imported statically only where a page needs it from the first paint", () => {
    const offenders = files(SRC)
      .map((p) => relative(SRC, p).split(sep).join("/"))
      .filter((rel) => !ALLOWED.has(rel) && STATIC_IMPORT.test(readFileSync(join(SRC, rel), "utf8")));
    expect(offenders).toEqual([]);
  });

  it("can still detect a static import (the guard is not vacuous)", () => {
    expect(STATIC_IMPORT.test(`import { createClient } from "@/lib/supabase/client";`)).toBe(true);
    expect(STATIC_IMPORT.test(`const { createClient } = await import("./client");`)).toBe(false);
  });
});
