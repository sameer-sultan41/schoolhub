"use client";

import { useLocale, useTranslations } from "next-intl";

import { DecisionDialog } from "@/components/decision-dialog";
import { useLateRegisterName } from "@/features/attendance/corrections/late-register-columns";
import { formatDate } from "@/lib/helpers";
import { ApiError, Services, type CorrectionAction, type LateRegisterRecord } from "@/services";
import {
  CORRECTION_DECISION_ERROR_FIELDS,
  CORRECTION_NOTE_FIELD,
  CORRECTION_REVIEW_NOTE_MAX_LENGTH,
} from "@/services/modules/attendance-corrections/attendance-corrections-constant";
import { createDecisionFormSchema } from "@/services/modules/attendance-corrections/attendance-corrections.schema";
import { LATE_REGISTERS_QUERY_MODULE } from "@/services/modules/late-registers/late-registers-constant";
import { STUDENT_ATTENDANCE_QUERY_MODULE } from "@/services/modules/student-attendance/student-attendance-constant";

export interface LateRegisterDecisionDialogProps {
  record: LateRegisterRecord;
  action: CorrectionAction;
  onOpenChange: (open: boolean) => void;
}

/** What `:approve` answers when the register no longer fits (a student left, leave approved). */
const NO_LONGER_FITS = 422;

/**
 * Approves or rejects one late register, with an optional note to its sender. An approval the
 * server refuses because the register no longer fits says to reject it instead.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function LateRegisterDecisionDialog({
  record,
  action,
  onOpenChange,
}: LateRegisterDecisionDialogProps) {
  const t = useTranslations("attendance");
  const locale = useLocale();
  const nameOf = useLateRegisterName();

  return (
    <DecisionDialog
      open
      onOpenChange={onOpenChange}
      copy={{
        title: t(`lateRegisters.decision.${action}.title`),
        description: t(`lateRegisters.decision.${action}.description`, {
          name: nameOf(record),
          date: formatDate(record.attendance_date, locale),
        }),
        submit: t(`corrections.decision.${action}.submit`),
        submitting: t(`lateRegisters.decision.${action}.submitting`),
        note: t("corrections.decision.note"),
        noteHint: t("corrections.decision.noteHint"),
        noteTooLong: t("corrections.decision.noteTooLong"),
      }}
      createSchema={createDecisionFormSchema}
      noteField={CORRECTION_NOTE_FIELD}
      noteMaxLength={CORRECTION_REVIEW_NOTE_MAX_LENGTH}
      knownFields={CORRECTION_DECISION_ERROR_FIELDS}
      decide={(note) => Services.lateRegisters.decideLateRegister(record.id, action, note)}
      queueModule={LATE_REGISTERS_QUERY_MODULE}
      // A rejection too: the register stops saying it is waiting.
      alsoRefresh={[STUDENT_ATTENDANCE_QUERY_MODULE]}
      successMessage={() => t(`lateRegisters.decision.${action}.done`)}
      describeError={(error) =>
        action === "approve" && error instanceof ApiError && error.status === NO_LONGER_FITS
          ? t("lateRegisters.decision.rejectInstead", { message: error.message })
          : undefined
      }
    />
  );
}
