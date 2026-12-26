"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Tabs, TabsList, TabsTrigger } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import type { TransportReportKind } from "@/services";
import {
  TRANSPORT_REPORT_KINDS,
  TRANSPORT_REPORT_SHARED_KEYS,
} from "@/services/modules/transport/reports/transport-reports-constant";

/** The four reports as tabs, one route each. A change of tab keeps the range and the campus. */
export function TransportReportKindTabs({ kind }: { kind: TransportReportKind }) {
  const t = useTranslations("transport.reports");
  const router = useRouter();
  const searchParams = useSearchParams();

  function open(next: string) {
    const kept = new URLSearchParams();
    for (const key of TRANSPORT_REPORT_SHARED_KEYS) {
      const value = searchParams.get(key);
      if (value) kept.set(key, value);
    }
    const query = kept.toString();
    router.push(`${Paths.TRANSPORT_REPORTS}/${next}${query ? `?${query}` : ""}`);
  }

  return (
    <Tabs value={kind} onValueChange={open}>
      <TabsList variant="line" aria-label={t("tabsLabel")} className="flex-wrap">
        {TRANSPORT_REPORT_KINDS.map((item) => (
          <TabsTrigger key={item} value={item}>
            {t(`kinds.${item}`)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
