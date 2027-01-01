"use client";

import Link from "next/link";
import { Globe, Moon, UserCircle } from "lucide-react";
import { useTranslations } from "next-intl";
import { useTheme } from "next-themes";

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  Button,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
  Switch,
} from "@schoolhub/ui";

import { audienceOf } from "@/components/audience-gate";
import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useSelectLocale } from "@/hooks/use-select-locale";
import { SUPPORTED_LOCALES, type SupportedLocale } from "@/lib/locale";
import { getInitials, stableSignedUrl } from "@/lib/helpers";
import { roleLabel } from "@/lib/role-label";
import { useSignOut } from "@/hooks/use-sign-out";

/**
 * Ported from packages/ui's partials/topbar/user-dropdown-menu.tsx. The vendor
 * version reads a real next-auth session; this now reads the real signed-in user via
 * `useCurrentUser()` (the same query `EntryCallout` uses — one cache entry, one
 * request). The trigger avatar moved in here from `header.tsx` so both it
 * and the panel's own avatar/name/email come from one fetch instead of two.
 *
 * No seeded account has an uploaded photo (`avatar_url` is null for all of them), so
 * every account showing the same stock Metronic photo read as "still not dynamic" even
 * though the name/email underneath it were real — `AvatarFallback` (Radix: renders
 * automatically whenever `AvatarImage` has no `src` or fails to load) shows the
 * person's own initials instead, which actually varies per account. `email` is
 * nullable (phone-only accounts exist) — falls back to phone, then to nothing shown.
 * The vendor's "Pro" billing badge is replaced with the user's real role, and its profile,
 * billing and forum links, which had no page behind them, with the one Account link.
 */

/** Metronic's own demo covered 5 unrelated languages with flags; this app ships 2. */
const LOCALE_FLAGS: Record<SupportedLocale, string> = {
  en: "/media/flags/united-states.svg",
  ur: "/media/flags/pakistan.svg",
};

export function UserDropdownMenu() {
  const t = useTranslations("nav");
  const tRoles = useTranslations("common.roles");
  const { locale, selectLocale } = useSelectLocale();
  const { theme, setTheme } = useTheme();
  const signOut = useSignOut();
  const { data: user, isPending, isError } = useCurrentUser();

  // Distinct from "still loading": an error (e.g. the API unreachable) must not sit on
  // the loading label forever, which reads as a hang rather than a real failure.
  const displayName = isPending
    ? t("profileLoading")
    : isError
      ? t("profileLoadFailed")
      : user.full_name;
  const contact = user?.email ?? user?.phone ?? null;
  // `/account` is a staff page: `AudienceGate` would send a platform operator back to the console.
  const isStaff = user !== undefined && audienceOf(user) === "staff";
  const initials = user ? getInitials(user.full_name) : "?";
  // One slug per assignment, so a role held at two campuses comes twice.
  const roles = [...new Set(user?.roles)].map((slug) => roleLabel(tRoles, slug)).join(", ");
  // Same re-signed-on-every-fetch link as staff photos (see lib/helpers.ts) —
  // without this, every current-user refetch (e.g. after selectLocale's router.refresh())
  // blinks this avatar to initials and re-downloads the same image.
  const avatarUrl = stableSignedUrl(user?.avatar_url ?? null);

  const handleThemeToggle = (checked: boolean) => {
    setTheme(checked ? "dark" : "light");
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          mode="icon"
          shape="circle"
          aria-label={t("account")}
          className="size-9 shrink-0"
        >
          <Avatar className="size-9 rounded-full border-2 border-green-500">
            {avatarUrl ? <AvatarImage src={avatarUrl} alt="" /> : null}
            <AvatarFallback className="text-xs font-medium">{initials}</AvatarFallback>
          </Avatar>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent className="w-64" side="bottom" align="end">
        <div className="flex items-center justify-between p-3">
          <div className="flex items-center gap-2">
            <Avatar className="h-9 w-9">
              {avatarUrl ? <AvatarImage src={avatarUrl} alt={displayName} /> : null}
              <AvatarFallback className="text-xs font-medium">{initials}</AvatarFallback>
            </Avatar>
            <div className="flex flex-col">
              <span className="text-mono text-sm font-semibold">{displayName}</span>
              {contact ? (
                <Link
                  href={user?.email ? `mailto:${user.email}` : `tel:${contact}`}
                  className="text-xs text-muted-foreground hover:text-primary"
                >
                  {contact}
                </Link>
              ) : null}
            </div>
          </div>
          {roles ? (
            <Badge variant="primary" appearance="light" size="sm">
              {roles}
            </Badge>
          ) : null}
        </div>

        <DropdownMenuSeparator />

        {isStaff && (
          <DropdownMenuItem asChild>
            <Link href={Paths.ACCOUNT} className="flex items-center gap-2">
              <UserCircle />
              {t("account")}
            </Link>
          </DropdownMenuItem>
        )}

        <DropdownMenuSub>
          <DropdownMenuSubTrigger className="flex items-center gap-2 hover:[&_[data-slot=badge]]:border-input data-[state=open]:[&_[data-slot=badge]]:border-input [&_[data-slot=dropdown-menu-sub-trigger-indicator]]:hidden">
            <Globe />
            <span className="relative flex grow items-center justify-between gap-2">
              {t("locale.label")}
              <Badge variant="outline" className="absolute end-0 top-1/2 -translate-y-1/2">
                {t(`locale.${locale}`)}
                <img
                  src={LOCALE_FLAGS[locale as SupportedLocale]}
                  className="h-3.5 w-3.5 rounded-full"
                  alt={t(`locale.${locale}`)}
                />
              </Badge>
            </span>
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-48">
            <DropdownMenuRadioGroup value={locale} onValueChange={selectLocale}>
              {SUPPORTED_LOCALES.map((code) => (
                <DropdownMenuRadioItem key={code} value={code} className="flex items-center gap-2">
                  <img
                    src={LOCALE_FLAGS[code]}
                    className="h-4 w-4 rounded-full"
                    alt={t(`locale.${code}`)}
                  />
                  <span>{t(`locale.${code}`)}</span>
                </DropdownMenuRadioItem>
              ))}
            </DropdownMenuRadioGroup>
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSeparator />

        <DropdownMenuItem
          className="flex items-center gap-2"
          onSelect={(event) => {
            event.preventDefault();
          }}
        >
          <Moon />
          <div className="flex grow items-center justify-between gap-2">
            {t("darkMode")}
            <Switch size="sm" checked={theme === "dark"} onCheckedChange={handleThemeToggle} />
          </div>
        </DropdownMenuItem>
        <div className="mt-1 p-2">
          <Button variant="outline" size="sm" className="w-full" onClick={signOut}>
            {t("signOut")}
          </Button>
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
