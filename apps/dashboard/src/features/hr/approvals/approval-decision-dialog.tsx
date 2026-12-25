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
import {
  createStaffLeaveNoteSchema,
  createStaffLeaveRequiredNoteSchema,
} from "@/services/modules/staff-leave-requests/staff-leave-requests.schema";

export interface ApprovalDecisionDialogProps {
  request: StaffLeaveRequestRecord;
  action: StaffLeaveDecision;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * Approves or rejects the current step of one staff leave request on `DecisionDialog` (inline
 * refusals in the server's words, the 409 race). It sends the step level the row showed, so a
 * request that moved on meanwhile is a 409, never a decision on the next step. A rejection needs
 * a comment, since the requester reads why; an approval's is optional. The queue and the balances
 * reload after either.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function ApprovalDecisionDialog({
  request,
  action,
  open,
  onOpenChange,
}: ApprovalDecisionDialogProps) {
  const t = useTranslations("hr");
  const leaveDates = useLeaveDates();
  const isReject = action === "reject";

  return (
    <DecisionDialog
      open={open}
      onOpenChange={onOpenChange}
      copy={{
        title: t(`approvals.decision.${action}.title`),
        description: t(`approvals.decision.${action}.description`, {
          name: request.staff_name,
          dates: leaveDates(request),
          level: request.current_approval_level,
          total: request.approvals.length,
        }),
        submit: t(`approvals.decision.${action}.submit`),
        submitting: t(`approvals.decision.${action}.submitting`),
        note: t(isReject ? "approvals.decision.requiredNote" : "approvals.decision.note"),
        noteHint: t(
          isReject ? "approvals.decision.requiredNoteHint" : "approvals.decision.noteHint",
        ),
        noteTooLong: t("approvals.decision.noteTooLong"),
        noteRequired: t("approvals.decision.noteRequired"),
      }}
      createSchema={isReject ? createStaffLeaveRequiredNoteSchema : createStaffLeaveNoteSchema}
      noteField={STAFF_LEAVE_NOTE_FIELD}
      noteMaxLength={STAFF_LEAVE_NOTE_MAX_LENGTH}
      knownFields={STAFF_LEAVE_DECISION_ERROR_FIELDS}
      decide={(note) =>
        Services.staffLeaveRequests.decideStaffLeave(
          request.id,
          action,
          request.current_approval_level,
          note,
        )
      }
      queueModule={STAFF_LEAVE_QUERY_MODULE}
      // A decision moves the days out of the balance's pending counter.
      alsoRefresh={[LEAVE_BALANCES_QUERY_MODULE]}
      successMessage={(decided) => {
        if (isReject) return t("approvals.decision.reject.done");
        return decided.status === "approved"
          ? t("approvals.decision.approve.done")
          : t("approvals.decision.approve.doneNextStep", { level: decided.current_approval_level });
      }}
    />
  );
}
