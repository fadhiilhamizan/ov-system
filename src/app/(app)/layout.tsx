import { cookies } from "next/headers";
import { AppShell } from "@/components/layout/app-shell";
import { SIDEBAR_COOKIE, SIDEBAR_COLLAPSED } from "@/lib/ui-prefs";
import { getCurrentUser } from "@/lib/auth";
import { getActiveEvent } from "@/lib/session";
import { getEvents, getRoleRequestsFor, getRoleRequests, getUnreadCount } from "@/lib/data/repo";
import { DEMO_COOKIE, demoActive } from "@/lib/demo";
import { requestableRolesFor } from "@/lib/permissions";
import { violetConfigured } from "@/lib/violet/llm";
import { isDeveloper } from "@/lib/developers";
import type { RoleRequest } from "@/lib/types";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  // Auth FIRST: getCurrentUser() redirects unauthenticated visitors to /login.
  // It must run before any data fetch - reads are RLS-gated, so an unauthed
  // request would otherwise get zero rows and crash on `activeEvent.id`
  // (rendering the error boundary instead of the login page).
  const [user, store] = await Promise.all([getCurrentUser(), cookies()]);
  const sandboxMode = demoActive(store.get(DEMO_COOKIE)?.value);
  // Read the sidebar state server-side so the first paint already has the
  // right width (no expand-then-collapse flash).
  const sidebarCollapsed = store.get(SIDEBAR_COOKIE)?.value === SIDEBAR_COLLAPSED;

  // Which roles this account may ask for (empty for admins, demo identities and
  // anonymous Tamu sessions - none of which pay for the lookup below).
  const roleOptions = sandboxMode ? [] : requestableRolesFor(user);

  // Runs on every navigation, so every read the shell needs goes out in ONE
  // wave. They all depend on the user and on nothing else, and each is a
  // Supabase round trip: this used to be five waves in a row (edition, edition
  // list, the account's role request, then the two badge counts), which cost
  // more than the page's own data. getActiveEvent and getEvents are cached per
  // request, so the page asking for them again costs nothing.
  //
  // The badge counts. Both are cheap and both are asked for by name: "ada
  // request yang belum ditangani" and "ada pesan baru" are questions you want
  // answered from wherever you happen to be, not only after opening the menu
  // that holds them. Each is skipped for the roles that cannot act on it
  // anyway: an unread count for a guest counts an inbox that cannot exist (they
  // share one anonymous identity), and the role-request queue is an admin-only
  // menu, so for everybody else the read would be one round trip to render
  // nothing.
  const [activeEvent, events, pendingRoleRequest, unreadInbox, pendingRoleRequests] = await Promise.all([
    getActiveEvent(),
    getEvents(),
    roleOptions.length
      ? getRoleRequestsFor(user.id).then((rs): RoleRequest | null => rs.find((r) => r.status === "pending") ?? null)
      : null,
    user.role === "guest" ? 0 : getUnreadCount(user.id),
    user.role === "admin"
      ? getRoleRequests().then((rs) => rs.filter((r) => r.status === "pending").length)
      : 0,
  ]);
  // Only accounts with NO role get nagged by the banner; those that already
  // have one change roles from the user menu instead.
  const showRoleBanner = roleOptions.length > 0 && user.role === "guest";

  // The Developer layer. An EMAIL allowlist rather than a role, so it never
  // reaches the access matrix, the role-request list, or the Panduan - see
  // src/lib/developers.ts. The beacons that feed that menu run for every real
  // account (a presence list of one developer would be pointless), but not for
  // guests, who share one anonymous identity, and not in demo mode, whose
  // database does not have the tables.
  const developer = isDeveloper(user);
  const beaconsEnabled = !sandboxMode && user.role !== "guest";

  const navBadges = { inbox: unreadInbox, roles: pendingRoleRequests };

  return (
    <AppShell
      user={user}
      badges={navBadges}
      events={events}
      activeEventId={activeEvent.id}
      sandboxMode={sandboxMode}
      activeEventLocked={!!activeEvent.locked}
      defaultCollapsed={sidebarCollapsed}
      roleOptions={roleOptions}
      pendingRoleRequest={pendingRoleRequest}
      showRoleBanner={showRoleBanner}
      violetEnabled={violetConfigured()}
      isDeveloper={developer}
      beaconsEnabled={beaconsEnabled}
    >
      {children}
    </AppShell>
  );
}
