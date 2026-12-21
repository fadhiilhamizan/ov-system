import type { NextConfig } from "next";

// Supabase is contacted directly from the browser (auth + PostgREST), so its
// origins have to be allowed in connect-src or every request is blocked.
const supabaseOrigins = [
  process.env.NEXT_PUBLIC_SUPABASE_URL,
  process.env.NEXT_PUBLIC_SUPABASE_DEMO_URL,
]
  .filter(Boolean)
  .join(" ");

/**
 * Second line of defence. None of these fix a bug we have - the point is that
 * they turn a hypothetical future XSS into a blocked request instead of a
 * stolen session, and stop the app being framed by someone else's page.
 *
 * 'unsafe-inline' on style-src is required by Tailwind's runtime styles, and on
 * script-src by Next's inline bootstrap. Moving script-src to a nonce is the
 * next step up, but it needs the whole app re-tested, so it is deliberately not
 * bundled into this change.
 */
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  `connect-src 'self' ${supabaseOrigins}`.trim(),
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join("; ");

const nextConfig: NextConfig = {
  // Hide the floating Next.js dev indicator ("N" button).
  devIndicators: false,

  // The app uses no `next/image` at all (every graphic is inline SVG), so the
  // image optimizer - and with it `sharp`, which currently carries unpatched
  // libvips CVEs through Next's own dependency tree - is never invoked. Saying
  // so explicitly keeps it that way if someone adds an <img> later.
  images: { unoptimized: true },

  // The XLSX import sends the file to a Server Action (actions/import.ts caps
  // it at 3 MB); the default 1 MB body limit would reject a legitimate file
  // before that check could explain why. 4 MB leaves room for the multipart
  // overhead.
  experimental: {
    serverActions: { bodySizeLimit: "4mb" },

    // The browser's page cache (v1.62.0). Every menu is dynamic, and with the
    // default `dynamic: 0` going back to a menu you left ten seconds ago
    // waited for a full server render again. Now a visited page is reused for
    // 30 s, and a page fully prefetched on hover (lib/use-intent-prefetch.ts)
    // for 60 s instead of the default 5 minutes.
    //
    // This cannot show you your OWN stale data: every Server Action that writes
    // calls revalidatePath (actions/revalidate.ts), and that, like a cookie
    // write (switching edition, language, demo mode), purges this whole cache.
    // What it can do is show somebody ELSE's edit up to that many seconds
    // late, which is why the numbers are small. Do not raise them much.
    staleTimes: { dynamic: 30, static: 60 },
  },

  // exceljs is Node-only (streams, zip) and only ever runs on the server, in
  // lib/import/xlsx.server.ts. Loading it from node_modules at runtime rather
  // than bundling it keeps the server build lean and its CommonJS internals intact.
  serverExternalPackages: ["exceljs"],

  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
          {
            key: "Strict-Transport-Security",
            value: "max-age=63072000; includeSubDomains; preload",
          },
          { key: "Content-Security-Policy", value: CSP },
        ],
      },
    ];
  },
};

export default nextConfig;
