"use client";

import { useTranslations } from "next-intl";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@schoolhub/ui";

import { CorrectionsTable } from "@/features/attendance/corrections/corrections-table";
import { LateRegistersTable } from "@/features/attendance/corrections/late-registers-table";
import { useUrlParams } from "@/hooks/use-url-params";
import {
  CORRECTIONS_VIEW_KEY,
  CORRECTIONS_VIEW_LATE,
  CORRECTIONS_VIEW_RECORDS,
} from "@/services/modules/late-registers/late-registers-constant";

/** `/attendance/corrections`: changes to saved records, and registers sent after their day was
 * locked. The open view is in the URL; both read the same status and Mine filters there. */
export function CorrectionsScreen() {
  const t = useTranslations("attendance");
  const { searchParams, setParams } = useUrlParams();
  const view =
    searchParams.get(CORRECTIONS_VIEW_KEY) === CORRECTIONS_VIEW_LATE
      ? CORRECTIONS_VIEW_LATE
      : CORRECTIONS_VIEW_RECORDS;

  return (
    <Tabs
      value={view}
      onValueChange={(value) => {
        setParams({ [CORRECTIONS_VIEW_KEY]: value === CORRECTIONS_VIEW_LATE ? value : null });
      }}
      className="space-y-4"
    >
      <TabsList variant="line" aria-label={t("corrections.views.label")}>
        <TabsTrigger value={CORRECTIONS_VIEW_RECORDS}>{t("corrections.views.records")}</TabsTrigger>
        <TabsTrigger value={CORRECTIONS_VIEW_LATE}>{t("corrections.views.late")}</TabsTrigger>
      </TabsList>
      <TabsContent value={CORRECTIONS_VIEW_RECORDS}>
        <CorrectionsTable />
      </TabsContent>
      <TabsContent value={CORRECTIONS_VIEW_LATE}>
        <LateRegistersTable />
      </TabsContent>
    </Tabs>
  );
}
