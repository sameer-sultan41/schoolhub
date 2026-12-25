"use client";

import { useTranslations } from "next-intl";

import { DecisionDialog } from "@/features/attendance/decision-dialog";
import { useLeaveDates } from "@/features/attendance/leave/use-leave-dates";
import { Services, type StaffLeaveDecision, type StaffLeaveRequestRecord } from "@/services";
import { LEAVE_BALANCES_QUERY_MODULE } from "@/services/modules/leave-balances/leave-balances-constant";
import {
  STAFF_LEAVE_DECISION_ERROR_FIELDS,
  STAFF_LEAVE_NOTE_FIELD,
  STAFF_LEAVE_NOTE_MAX_LENGTH,
  STAFF_LEAVE_QUERY_MODULE,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import { createStaffLeaveRequiredNoteSchema } from "@/services/modules/staff-leave-requests/staff-leave-requests.schema";

export interface AdminDecisionDialogProps {
  request: StaffLeaveRequestRecord;
  action: StaffLeaveDecision;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * HR decides the current step in place of its assignee (`:decide-as-admin`), with a required
 * reason the server audits. The server still refuses HR's own request, the subject's and a second
 * step by one person; those refusals show inline. The step level the row showed goes along, so a
 * request that moved on meanwhile is `DecisionDialog`'s 409, never a decision on the next step.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function AdminDecisionDialog({
  request,
  action,
  open,
  onOpenChange,
}: AdminDecisionDialogProps) {
  const t = useTranslations("hr");
  const leaveDates = useLeaveDates();

  return (
    <DecisionDialog
      open={open}
      onOpenChange={onOpenChange}
      copy={{
        title: t(`approvals.admin.${action}.title`),
        description: t(`approvals.admin.${action}.description`, {
          name: request.staff_name,
          dates: leaveDates(request),
          level: request.current_approval_level,
          total: request.approvals.length,
        }),
        submit: t(`approvals.admin.${action}.submit`),
        submitting: t(`approvals.admin.${action}.submitting`),
        note: t("approvals.admin.note"),
        noteHint: t("approvals.admin.noteHint"),
        noteTooLong: t("approvals.decision.noteTooLong"),
        noteRequired: t("approvals.admin.noteRequired"),
      }}
      createSchema={createStaffLeaveRequiredNoteSchema}
      noteField={STAFF_LEAVE_NOTE_FIELD}
      noteMaxLength={STAFF_LEAVE_NOTE_MAX_LENGTH}
      knownFields={STAFF_LEAVE_DECISION_ERROR_FIELDS}
      decide={(note) =>
        Services.staffLeaveRequests.decideStaffLeaveAsAdmin(request.id, {
          level: request.current_approval_level,
          approve: action === "approve",
          note,
        })
      }
      queueModule={STAFF_LEAVE_QUERY_MODULE}
      alsoRefresh={[LEAVE_BALANCES_QUERY_MODULE]}
      successMessage={() => t("approvals.admin.done")}
    />
  );
}
