"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { SAVED_REPORT_KEYS } from "@/features/reporting/reporting-permissions";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { ReportConfig, ReportDefinition } from "@/services";
import { SavedReportFormDialog } from "./saved-report-form-dialog";

export interface SaveReportButtonProps {
  definition: ReportDefinition;
  /** What was run: it is saved as it is. */
  config: ReportConfig;
}

/** Saves the report on screen under a name. Nothing for someone who may not save. */
export function SaveReportButton({ definition, config }: SaveReportButtonProps) {
  const t = useTranslations("reporting.saved");
  const labels = useReportLabels();
  const { data: user } = useCurrentUser();
  const [isOpen, setIsOpen] = useState(false);

  if (!hasPermission(user, SAVED_REPORT_KEYS.create)) return null;
  return (
    <>
      <Button
        variant="outline"
        onClick={() => {
          setIsOpen(true);
        }}
      >
        {t("actions.save")}
      </Button>
      {isOpen && (
        <SavedReportFormDialog
          report={{ key: definition.key, name: labels.title(definition), config }}
          onClose={() => {
            setIsOpen(false);
          }}
        />
      )}
    </>
  );
}
