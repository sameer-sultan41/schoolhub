import type { ReactNode } from "react";
import { NextIntlClientProvider } from "next-intl";
import { getLocale, getMessages } from "next-intl/server";
import { connection } from "next/server";
import { ThemeProvider } from "next-themes";
import { Toaster } from "@schoolhub/ui/toaster";
import { AppProviders } from "@/providers/providers";
import { publicRuntimeConfig } from "@/lib/env";
import { directionFor } from "@/lib/locale";
import { preferenceDataAttributes } from "@/config/preferences-config";
import { readPreferencesFromCookies } from "@/lib/preferences/preferences-cookies.server";
import { PreferencesProvider } from "@/providers/preferences-provider";
import { RuntimeConfigProvider } from "@/providers/runtime-config-provider";

import "./globals.css";

export default async function RootLayout({ children }: { children: ReactNode }) {
  // Request-time render, so the config below is this server's env, never the build's.
  await connection();
  const locale = await getLocale();
  const messages = await getMessages();
  const preferences = await readPreferencesFromCookies();

  return (
    // The preference data-attributes (data-theme-preset, data-sidebar-variant,
    // data-content-layout, data-navbar-style — see lib/preferences/preferences-config.ts)
    // apply app-wide, not just under (app)/shell's Shell: (auth)/login has no sidebar
    // to vary, but it still wants the same colour preset, so this can't be toggled on
    // mount by Shell alone. `readPreferencesFromCookies` is what lets the first server
    // render already agree with whatever a returning viewer chose last time — no
    // hydration flash to a default before the client re-applies it.
    // dir flips the whole app to RTL for Urdu — every layout in this app uses logical
    // CSS properties (start/end, not left/right) specifically so this one switch works.
    <html
      lang={locale}
      dir={directionFor(locale)}
      suppressHydrationWarning
      {...preferenceDataAttributes(preferences)}
    >
      <body>
        <NextIntlClientProvider locale={locale} messages={messages}>
          {/* Toaster reads `useTheme()` (packages/ui/src/components/sonner.tsx) to pass
              sonner its light/dark styling — it must be a DESCENDANT of ThemeProvider for
              that to resolve anything. As a sibling, `useTheme()` sees no provider, falls
              back to sonner's own "system" default, and sonner then reads the OS's colour
              scheme directly — independent of this app's actual (light-by-default) theme,
              which is how a toast could render dark chrome under an all-light UI. */}
          <ThemeProvider attribute="class" defaultTheme="light" enableSystem={false}>
            <PreferencesProvider initialValues={preferences}>
              <RuntimeConfigProvider config={publicRuntimeConfig()}>
                <AppProviders>{children}</AppProviders>
              </RuntimeConfigProvider>
            </PreferencesProvider>
            <Toaster />
          </ThemeProvider>
        </NextIntlClientProvider>
      </body>
    </html>
  );
}
