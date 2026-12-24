import type { Metadata } from "next";
import { Suspense } from "react";
import { getTranslations } from "next-intl/server";

import { VerifyCertificate } from "@/features/verify/verify-certificate";
import { PLATFORM_NAME } from "@/lib/constants";

/** The URL holds a certificate's code, so no search engine keeps it and no referrer carries it
 * (ADR-0050); `next.config.ts` sends the same referrer policy as a header. */
export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("verify");
  return {
    title: t("metaTitle"),
    referrer: "no-referrer",
    robots: { index: false, follow: false },
  };
}

export default async function VerifyPage() {
  const t = await getTranslations("verify");
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h1 className="text-2xl font-semibold tracking-tight">{t("title")}</h1>
        <p className="text-sm text-muted-foreground">{t("intro", { platform: PLATFORM_NAME })}</p>
      </div>
      <Suspense>
        <VerifyCertificate />
      </Suspense>
    </div>
  );
}
