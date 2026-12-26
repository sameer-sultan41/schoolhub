"use client";

import { useTranslations } from "next-intl";

import { DecisionDialog } from "@/components/decision-dialog";
import { useLeaveDates } from "@/features/attendance/leave/use-leave-dates";
import { Services, type StaffLeaveRequestRecord } from "@/services";
import { LEAVE_BALANCES_QUERY_MODULE } from "@/services/modules/leave-balances/leave-balances-constant";
import {
  STAFF_LEAVE_NOTE_MAX_LENGTH,
  STAFF_LEAVE_QUERY_MODULE,
  STAFF_LEAVE_REVOKE_ERROR_FIELDS,
  STAFF_LEAVE_REVOKE_FIELD,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import { createStaffLeaveRevokeSchema } from "@/services/modules/staff-leave-requests/staff-leave-requests.schema";

export interface RevokeLeaveDialogProps {
  request: StaffLeaveRequestRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * HR takes approved leave back (`:revoke`), after its start too, with a required reason the
 * server audits.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function RevokeLeaveDialog({ request, open, onOpenChange }: RevokeLeaveDialogProps) {
  const t = useTranslations("hr");
  const leaveDates = useLeaveDates();

  return (
    <DecisionDialog
      open={open}
      onOpenChange={onOpenChange}
      copy={{
        title: t("approvals.revoke.title"),
        description: t("approvals.revoke.description", {
          name: request.staff_name,
          dates: leaveDates(request),
        }),
        submit: t("approvals.revoke.submit"),
        submitting: t("approvals.revoke.submitting"),
        note: t("approvals.revoke.reason"),
        noteHint: t("approvals.revoke.reasonHint"),
        noteTooLong: t("approvals.reassign.reasonTooLong"),
        noteRequired: t("approvals.revoke.reasonRequired"),
      }}
      createSchema={createStaffLeaveRevokeSchema}
      noteField={STAFF_LEAVE_REVOKE_FIELD}
      noteMaxLength={STAFF_LEAVE_NOTE_MAX_LENGTH}
      knownFields={STAFF_LEAVE_REVOKE_ERROR_FIELDS}
      decide={(reason) => Services.staffLeaveRequests.revokeStaffLeave(request.id, reason)}
      queueModule={STAFF_LEAVE_QUERY_MODULE}
      alsoRefresh={[LEAVE_BALANCES_QUERY_MODULE]}
      successMessage={() => t("approvals.revoke.done", { name: request.staff_name })}
    />
  );
}
