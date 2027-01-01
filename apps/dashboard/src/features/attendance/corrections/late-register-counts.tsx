"use client";

import { useLocale, useTranslations } from "next-intl";

import type { LateRegisterRecord } from "@/services";
import { MARKABLE_STATUSES } from "@/services/modules/student-attendance/student-attendance-constant";

/** How many students a late register puts under each status it uses: "Present 38 · Absent 2". */
export function LateRegisterCounts({ counts }: { counts: LateRegisterRecord["counts"] }) {
  const t = useTranslations("attendance");
  const locale = useLocale();
  return (
    <>
      {MARKABLE_STATUSES.filter((status) => counts[status] > 0)
        .map((status) => `${t(`status.${status}`)} ${counts[status].toLocaleString(locale)}`)
        .join(" · ")}
    </>
  );
}
