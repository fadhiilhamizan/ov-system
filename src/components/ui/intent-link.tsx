"use client";
import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps } from "react";

/**
 * How long the pointer has to rest on a link before it counts as intent.
 * Long enough that sweeping the mouse down the sidebar does not render every
 * page on the way past it, short enough to stay well ahead of the click (a
 * hover-to-click gap is typically 200 to 400 ms).
 */
export const HOVER_INTENT_MS = 80;

/**
 * A `<Link>` that prefetches its FULL page once someone shows they are about
 * to open it: the pointer resting on it, keyboard focus, or a finger touching
 * it. Used for the menu entries (sidebar, phone tab bar).
 *
 * Why this is needed at all: every menu is dynamic and has a `loading.tsx`, so
 * the default prefetch (`prefetch={null}`, "auto") fetches only the shell down
 * to that skeleton, and a click still waits a full server round trip for the
 * data. `prefetch={true}` fetches the whole page, and the click then renders
 * straight from the browser's cache. It is switched on per link, on intent,
 * rather than set on every menu entry: a sidebar full of `prefetch={true}`
 * would render all sixteen pages on every page load.
 *
 * NOT `router.prefetch(href)`: for a dynamic page that is the same "auto"
 * prefetch, so it never fetched the data (measured: the click still made a
 * request). Its `kind` option that would change that is undocumented.
 *
 * The prefetched copy lives for `staleTimes.static` (next.config.ts), and any
 * Server Action that writes purges it through revalidatePath, so what you just
 * saved is never shown stale. Only somebody ELSE's edit can be up to that old.
 */
export function IntentLink({
  onMouseEnter, onMouseLeave, onFocus, onTouchStart, prefetch, ...props
}: ComponentProps<typeof Link>) {
  const [intent, setIntent] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);

  const now = () => {
    clearTimeout(timer.current);
    setIntent(true);
  };

  return (
    <Link
      {...props}
      // An explicit `prefetch={false}` from the caller still wins.
      prefetch={prefetch === false ? false : intent ? true : null}
      onMouseEnter={(e) => {
        onMouseEnter?.(e);
        clearTimeout(timer.current);
        timer.current = setTimeout(now, HOVER_INTENT_MS);
      }}
      onMouseLeave={(e) => {
        onMouseLeave?.(e);
        clearTimeout(timer.current);
      }}
      onFocus={(e) => {
        onFocus?.(e);
        now();
      }}
      onTouchStart={(e) => {
        onTouchStart?.(e);
        now();
      }}
    />
  );
}
