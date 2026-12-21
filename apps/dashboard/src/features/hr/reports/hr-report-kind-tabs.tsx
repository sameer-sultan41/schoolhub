"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { Tabs, TabsList, TabsTrigger } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import type { HrReportKind } from "@/services";
import {
  HR_REPORT_KINDS,
  HR_REPORT_URL_KEYS,
} from "@/services/modules/hr-reports/hr-reports-constant";

/** What a tab change keeps: the filters every report but the history shares. */
const SHARED_KEYS = [
  HR_REPORT_URL_KEYS.from,
  HR_REPORT_URL_KEYS.to,
  HR_REPORT_URL_KEYS.campus,
  HR_REPORT_URL_KEYS.department,
  HR_REPORT_URL_KEYS.designation,
] as const;

/**
 * The six reports as tabs, one route each (`/hr/reports/<kind>`). A tab change keeps the range
 * and the organisation filters, and drops the rest (the page, the kind's own filters).
 */
export function HrReportKindTabs({ kind }: { kind: HrReportKind }) {
  const t = useTranslations("hr.reports");
  const router = useRouter();
  const searchParams = useSearchParams();

  function open(next: string) {
    const kept = new URLSearchParams();
    for (const key of SHARED_KEYS) {
      const value = searchParams.get(key);
      if (value) kept.set(key, value);
    }
    const query = kept.toString();
    router.push(`${Paths.HR_REPORTS}/${next}${query ? `?${query}` : ""}`);
  }

  return (
    <Tabs value={kind} onValueChange={open}>
      <TabsList variant="line" aria-label={t("tabsLabel")} className="flex-wrap">
        {HR_REPORT_KINDS.map((item) => (
          <TabsTrigger key={item} value={item}>
            {t(`kinds.${item}`)}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
