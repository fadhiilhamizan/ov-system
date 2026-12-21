"use client";
import * as React from "react";
import { useRouter } from "next/navigation";
import {
  ChevronsUpDown, LogOut, Loader2, UserRoundCheck, KeyRound, TerminalSquare, UserCog, Users,
} from "lucide-react";
import Link from "next/link";
import { loadBrowserClient } from "@/lib/supabase/load-client";
import { exitGuestMode } from "@/lib/actions/session";
import { ROLE_META } from "@/lib/constants";
import { RoleRequestDialog } from "@/components/roles/role-request-dialog";
import { ChangePasswordDialog } from "@/components/auth/change-password-dialog";
import { EditAccountDialog } from "@/components/auth/edit-account-dialog";
import { Avatar } from "@/components/ui/avatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useT } from "@/lib/i18n/provider";
import { Keyboard } from "lucide-react";
import { runShortcutCommand } from "./keyboard-shortcuts";
import type { AppUser, RequestableRole, RoleRequest } from "@/lib/types";

export function UserMenu({
  user,
  roleOptions = [],
  pendingRoleRequest = null,
  isDeveloper = false,
}: {
  user: AppUser;
  roleOptions?: RequestableRole[];
  pendingRoleRequest?: RoleRequest | null;
  /** Renders the one and only entry point to /developer. False for everyone
   *  whose address is not on the allowlist, which is almost everyone. */
  isDeveloper?: boolean;
}) {
  const t = useT();
  const router = useRouter();
  const [pending, start] = React.useTransition();
  const [requestOpen, setRequestOpen] = React.useState(false);
  const [passwordOpen, setPasswordOpen] = React.useState(false);
  const [accountOpen, setAccountOpen] = React.useState(false);

  // Any real account except an admin can use the flow - a role-less account to
  // get its first role, an existing one to move up or down. The server decides
  // the option list (see `requestableRolesFor`).
  const showRoleRequest = roleOptions.length > 0;
  // Guest is an anonymous Supabase session with no email and no password, so
  // there is nothing to change. (Demo mode never renders this menu at all -
  // the topbar shows the RoleSwitcher instead.)
  //
  // A SHARED account has no "my password": coordinator@ / staff@ / intern@ are
  // handed to a whole committee, so one person changing it locks everybody
  // else out. The menu entry is replaced by a line saying why, and the
  // database refuses the change as well - the browser talks to Supabase
  // directly here, so hiding a menu item is only the polite half (see the
  // trigger in migration 0051).
  const showChangePassword = user.role !== "guest" && !!user.email && !user.isShared;
  // Editing your own name and picture needs an account, nothing more.
  const showEditAccount = user.role !== "guest";

  function signOut() {
    start(async () => {
      if (user.role === "guest") {
        // Drop the anonymous session too (guest mode signs in anonymously),
        // otherwise the anon session would linger after "logout".
        await (await loadBrowserClient()).auth.signOut();
        await exitGuestMode();
        return;
      }
      await (await loadBrowserClient()).auth.signOut();
      router.push("/login");
      router.refresh();
    });
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          aria-keyshortcuts="Shift+U"
          aria-label={t("Menu akun")}
          className="flex items-center gap-2 rounded-lg border border-border bg-card px-1.5 py-1 text-left shadow-sm transition-colors hover:bg-muted focus:outline-none focus:ring-2 focus:ring-ring sm:px-2 sm:py-1.5"
        >
          <Avatar name={user.name} color={user.avatarColor} character={user.avatar} size={28} />
          <div className="hidden min-w-0 leading-tight sm:block">
            <div className="truncate text-xs font-semibold">{user.name}</div>
            <div className="truncate text-[11px] text-muted-foreground">{t(ROLE_META[user.role].label)}</div>
          </div>
          <ChevronsUpDown className="size-3.5 text-muted-foreground" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel>
            <div className="font-medium text-foreground">{user.name}</div>
            <div className="text-[11px] text-muted-foreground">{user.email}</div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          {showRoleRequest && (
            <DropdownMenuItem onSelect={() => setRequestOpen(true)}>
              <UserRoundCheck />{" "}
              {pendingRoleRequest
                ? t("Ubah Pengajuan Peran")
                : user.role === "guest"
                  ? t("Ajukan Peran")
                  : t("Ajukan Ubah Peran")}
            </DropdownMenuItem>
          )}
          {showEditAccount && (
            <DropdownMenuItem onSelect={() => setAccountOpen(true)}>
              <UserCog /> {t("Ubah Informasi Akun")}
            </DropdownMenuItem>
          )}
          {showChangePassword && (
            <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
              <KeyRound /> {t("Ubah Kata Sandi")}
            </DropdownMenuItem>
          )}
          {user.isShared && (
            <div className="flex items-start gap-2 px-2 py-1.5 text-[11px] leading-snug text-muted-foreground">
              <Users className="mt-0.5 size-3.5 shrink-0" />
              {t("Akun bersama: kata sandinya tidak bisa diubah dari sini.")}
            </div>
          )}
          {/* The only link to /developer anywhere in the app. It is not in the
              sidebar, the search palette, the access matrix, the Panduan, or
              Violet's route table - see src/lib/developers.ts. */}
          {isDeveloper && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href="/developer">
                  <TerminalSquare /> Developer
                </Link>
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={() => runShortcutCommand("help")}>
            <Keyboard /> {t("Pintasan keyboard")}
            <kbd className="ml-auto rounded border border-border bg-muted px-1 font-mono text-[10px] text-muted-foreground">?</kbd>
          </DropdownMenuItem>
          <DropdownMenuItem destructive onSelect={(e) => { e.preventDefault(); signOut(); }}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <LogOut />} {t("Keluar")}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      {showChangePassword && (
        <ChangePasswordDialog email={user.email} open={passwordOpen} onOpenChange={setPasswordOpen} />
      )}
      {showEditAccount && (
        <EditAccountDialog user={user} open={accountOpen} onOpenChange={setAccountOpen} />
      )}

      {showRoleRequest && (
        <RoleRequestDialog
          options={roleOptions}
          existing={pendingRoleRequest}
          open={requestOpen}
          onOpenChange={setRequestOpen}
        />
      )}
    </>
  );
}
