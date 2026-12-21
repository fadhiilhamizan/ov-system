/**
 * The browser Supabase client, loaded only when it is about to be used.
 *
 * `@supabase/supabase-js` is the largest library the browser downloads (about
 * 54 KB compressed, 243 KB raw), and the app shell only needs it for rare
 * clicks: signing out, and the change-password dialog. A static
 * `import { createClient } from "./client"` anywhere in the shell put it on
 * EVERY page, before the page could become interactive (v1.63.0 measured it
 * on all 16 menus). Pages that genuinely need it from the first paint (login,
 * signup, the share landing) still import `./client` directly.
 *
 * `no-static-client.test.ts` fails if a shell component imports `./client`
 * statically again.
 */
export async function loadBrowserClient() {
  const { createClient } = await import("./client");
  return createClient();
}
