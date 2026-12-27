"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertContent, AlertDescription, Button } from "@schoolhub/ui";

import type { SavedReportRecord } from "@/services";
import { useSavedReportAccess } from "./use-saved-report-access";

export interface CopiedReportNoticeProps {
  /** The copy, which the viewer owns. */
  record: SavedReportRecord;
  onSchedule: () => void;
}

/** What a copy is called and that it can now be scheduled: the list's own filter may hide it. */
export function CopiedReportNotice({ record, onSchedule }: CopiedReportNoticeProps) {
  const t = useTranslations("reporting.saved.copy");
  const { canSchedule } = useSavedReportAccess(record);

  return (
    <Alert variant="info" appearance="light" role="status">
      <AlertContent className="wrap-anywhere">
        <AlertDescription>
          {t(canSchedule ? "yoursToSchedule" : "yours", { name: record.name })}
        </AlertDescription>
        {canSchedule && (
          <Button variant="outline" size="sm" className="mt-2 w-fit" onClick={onSchedule}>
            {t("schedule")}
          </Button>
        )}
      </AlertContent>
    </Alert>
  );
}
