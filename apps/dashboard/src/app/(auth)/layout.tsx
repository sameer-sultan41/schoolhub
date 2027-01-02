import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";
import { Card, CardContent } from "@schoolhub/ui";

import { LocaleSwitch } from "@/components/locale-switch";
import { PlatformLogo } from "@/components/platform-logo";
import { Paths } from "@/config/paths";

/**
 * The split screen around sign-in, invitations and password resets. Staff, parents and students all
 * see it, so its words are for all of them.
 */
export default async function AuthLayout({ children }: { children: ReactNode }) {
  const t = await getTranslations("auth.login");

  return (
    <div className="grid min-h-dvh lg:grid-cols-2">
      <div className="order-2 flex flex-col items-center justify-center gap-4 p-8 lg:order-1 lg:p-10">
        <LocaleSwitch />
        <Card className="w-full max-w-[400px]">
          <CardContent className="p-6">{children}</CardContent>
        </Card>
      </div>

      <div className="order-1 bg-muted lg:order-2 lg:m-5 lg:rounded-xl lg:border lg:border-border">
        <div className="flex flex-col gap-4 p-8 lg:p-16">
          <Link href={Paths.DASHBOARD} className="self-start">
            <PlatformLogo />
          </Link>

          <div className="flex flex-col gap-3">
            <h3 className="text-mono text-2xl font-semibold">{t("brandTitle")}</h3>
            <div className="text-base font-medium text-secondary-foreground">
              {t("brandDescription")}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
