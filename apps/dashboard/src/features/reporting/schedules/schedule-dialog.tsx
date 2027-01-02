"use client";

import { useTranslations } from "next-intl";

import { ReportingConfirmDialog } from "@/features/reporting/shared/reporting-confirm-dialog";
import { Services, type ReportScheduleRecord } from "@/services";
import type { ScheduleAction } from "./schedule-access";
import { ScheduleFormDialog } from "./schedule-form-dialog";

export interface ScheduleDialogProps {
  action: ScheduleAction;
  schedule: ReportScheduleRecord;
  onClose: () => void;
  /** For a page about this schedule, which has nothing to show once it is gone. */
  onDeleted?: () => void;
}

/** The dialog behind each action of a schedule, in the list and on its page. */
export function ScheduleDialog({ action, schedule, onClose, onDeleted }: ScheduleDialogProps) {
  const t = useTranslations("reporting.schedules");
  const name = schedule.saved_report_name;

  switch (action) {
    case "edit":
      return <ScheduleFormDialog schedule={schedule} onClose={onClose} />;
    case "pause":
      return (
        <ReportingConfirmDialog
          title={t("pause.title", { name })}
          description={t(schedule.is_own ? "pause.own" : "pause.others")}
          confirmLabel={t("pause.confirm")}
          action={() => Services.reportSchedules.pauseSchedule(schedule.id)}
          doneMessage={() => t("pause.done")}
          conflictText={t("pause.conflict")}
          onClose={onClose}
        />
      );
    case "resume":
      return (
        <ReportingConfirmDialog
          title={t("resume.title", { name })}
          description={t("resume.description")}
          confirmLabel={t("resume.confirm")}
          action={() => Services.reportSchedules.resumeSchedule(schedule.id)}
          doneMessage={() => t("resume.done")}
          conflictText={t("resume.conflict")}
          onClose={onClose}
        />
      );
    case "delete":
      return (
        <ReportingConfirmDialog
          title={t("delete.title", { name })}
          description={t("delete.description")}
          confirmLabel={t("delete.confirm")}
          isDestructive
          action={() => Services.reportSchedules.deleteSchedule(schedule.id)}
          doneMessage={() => t("delete.done")}
          conflictText={t("delete.conflict")}
          onDone={onDeleted}
          onClose={onClose}
        />
      );
  }
}
