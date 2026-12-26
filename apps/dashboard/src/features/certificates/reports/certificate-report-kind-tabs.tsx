"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Tabs, TabsList, TabsTrigger } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { CertificateReportKind } from "@/services";
import {
  CERTIFICATE_REPORT_CONFIG,
  CERTIFICATE_REPORT_KINDS,
} from "@/services/modules/certificate-reports/certificate-reports-constant";

/** What a tab change keeps: the range. Every other filter belongs to one report. */
const SHARED_KEYS = ["from", "to"] as const;

/** The reports the viewer holds the key of, one route each. */
export function CertificateReportKindTabs({ kind }: { kind: CertificateReportKind }) {
  const t = useTranslations("certificates.reports");
  const router = useRouter();
  const searchParams = useSearchParams();
  const { data: user } = useCurrentUser();
  const kinds = CERTIFICATE_REPORT_KINDS.filter((item) =>
    hasPermission(user, CERTIFICATE_REPORT_CONFIG[item].permission),
  );
  if (kinds.length === 0) return null;

  function open(next: string) {
    const kept = new URLSearchParams();
    for (const key of SHARED_KEYS) {
      const value = searchParams.get(key);
      if (value) kept.set(key, value);
    }
    const query = kept.toString();
    router.push(`${Paths.CERTIFICATES_REPORTS}/${next}${query ? `?${query}` : ""}`);
  }

  return (
    <Tabs value={kind} onValueChange={open}>
      <TabsList variant="line" aria-label={t("tabsLabel")} className="flex-wrap">
        {kinds.map((item) => (
          <TabsTrigger key={item} value={item}>
            {t(`kinds.${item}`)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
