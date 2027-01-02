"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";

import { DecisionDialog } from "@/components/decision-dialog";
import { useLateRegisterName } from "@/features/attendance/corrections/late-register-columns";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type CorrectionAction, type LateRegisterRecord } from "@/services";
import {
  CORRECTION_DECISION_ERROR_FIELDS,
  CORRECTION_NOTE_FIELD,
  CORRECTION_REVIEW_NOTE_MAX_LENGTH,
} from "@/services/modules/attendance-corrections/attendance-corrections-constant";
import { createDecisionFormSchema } from "@/services/modules/attendance-corrections/attendance-corrections.schema";
import {
  LATE_REGISTERS_DETAIL_RESOURCE,
  LATE_REGISTERS_QUERY_MODULE,
} from "@/services/modules/late-registers/late-registers-constant";
import { STUDENT_ATTENDANCE_QUERY_MODULE } from "@/services/modules/student-attendance/student-attendance-constant";
import { rowIssuesFromError } from "@/services/shared/row-issues";

export interface LateRegisterDecisionDialogProps {
  record: LateRegisterRecord;
  action: CorrectionAction;
  onOpenChange: (open: boolean) => void;
}

/**
 * Approves or rejects one late register, with an optional note to its sender. An approval the
 * server refuses over some students names them, and says to reject the register instead.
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
  const detail = useQuery({
    queryKey: queryKeys.detail(
      LATE_REGISTERS_QUERY_MODULE,
      LATE_REGISTERS_DETAIL_RESOURCE,
      record.id,
    ),
    queryFn: () => Services.lateRegisters.fetchLateRegister(record.id),
    enabled: action === "approve",
  });

  function describeApproval(error: unknown): string | undefined {
    const refused = rowIssuesFromError(error);
    // A closed session or a new holiday refuses the day itself, and sending again won't help.
    if (refused.size === 0 || !(error instanceof Error)) return undefined;
    const names = (detail.data?.entries ?? []).flatMap((entry) =>
      refused.has(entry.student_id) && entry.student_name ? [entry.student_name] : [],
    );
    return names.length === 0
      ? t("lateRegisters.decision.rejectInstead", { message: error.message })
      : t("lateRegisters.decision.rejectInsteadNamed", {
          message: error.message,
          names: names.join(", "),
        });
  }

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
      describeError={action === "approve" ? describeApproval : undefined}
    />
  );
}
