"use client";

import { useTranslations } from "next-intl";
import { CalendarClock, Copy } from "lucide-react";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { RowIconButton } from "@/features/admissions/row-icon-button";
import type { SavedReportRecord } from "@/services";
import { useSavedReportAccess } from "./use-saved-report-access";

export type SavedReportAction = "schedule" | "copy" | "edit" | "delete";

export interface SavedReportRowActionsProps {
  record: SavedReportRecord;
  onAction: (action: SavedReportAction, record: SavedReportRecord) => void;
}

/** A component, not part of the column: what it reads can arrive after the row is shown. */
export function SavedReportRowActions({ record, onAction }: SavedReportRowActionsProps) {
  const t = useTranslations("reporting.saved.actions");
  const { canSchedule, canCopy, canEdit, canDelete } = useSavedReportAccess(record);
  const { name } = record;

  return (
    <div className="flex items-center gap-1">
      {canSchedule && (
        <RowIconButton
          label={t("scheduleRow", { name })}
          icon={CalendarClock}
          onClick={() => {
            onAction("schedule", record);
          }}
        />
      )}
      {canCopy && (
        <RowIconButton
          label={t("copyRow", { name })}
          icon={Copy}
          onClick={() => {
            onAction("copy", record);
          }}
        />
      )}
      <RowEditRemoveActions
        editLabel={canEdit ? t("editRow", { name }) : undefined}
        onEdit={() => {
          onAction("edit", record);
        }}
        removeLabel={canDelete ? t("deleteRow", { name }) : undefined}
        onRemove={() => {
          onAction("delete", record);
        }}
      />
    </div>
  );
}
