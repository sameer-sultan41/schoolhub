"use client";

import { useMemo, useState } from "react";
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { useForm } from "react-hook-form";
import { toast } from "sonner";
import {
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
  Textarea,
} from "@schoolhub/ui";

import { FormDialogLayout } from "@/components/form-dialog-layout";
import { StaffAccountPicker, type PickedStaffAccount } from "@/components/staff-account-picker";
import { useLeaveDates } from "@/features/attendance/leave/use-leave-dates";
import { useFormDialogSubmit } from "@/hooks/use-form-dialog-submit";
import { HTTP_STATUS_CONFLICT } from "@/lib/constants";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services, type StaffLeaveRequestRecord } from "@/services";
import {
  STAFF_LEAVE_NOTE_MAX_LENGTH,
  STAFF_LEAVE_QUERY_MODULE,
  STAFF_LEAVE_REASSIGN_ERROR_FIELDS,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import { staffLeaveSelfIds } from "@/services/modules/staff-leave-requests/staff-leave-requests-helper";
import {
  createStaffLeaveReassignSchema,
  type StaffLeaveReassignFormValues,
} from "@/services/modules/staff-leave-requests/staff-leave-requests.schema";

export interface ReassignDialogProps {
  request: StaffLeaveRequestRecord;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

/**
 * HR points the current step at another person (`:reassign`), with a required reason the server
 * audits: the way out when an assignee has left or is away. It names the step level the row
 * showed; a request that moved on meanwhile is a 409, and the queue reloads. The server refuses
 * the subject and the submitter as assignees; the picker already leaves the submitter out.
 *
 * Mounting contract: the caller mounts this only while it is open.
 */
export function ReassignDialog({ request, open, onOpenChange }: ReassignDialogProps) {
  const t = useTranslations("hr");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const leaveDates = useLeaveDates();
  const [picked, setPicked] = useState<PickedStaffAccount | null>(null);

  const schema = useMemo(
    () =>
      createStaffLeaveReassignSchema({
        assigneeRequired: t("approvals.reassign.assigneeRequired"),
        reasonRequired: t("approvals.reassign.reasonRequired"),
        reasonTooLong: t("approvals.reassign.reasonTooLong"),
      }),
    [t],
  );
  const form = useForm<StaffLeaveReassignFormValues>({
    resolver: zodResolver(schema),
    defaultValues: { assignee_user_id: "", reason: "" },
  });

  const { handleSubmit, formError, isPending } = useFormDialogSubmit({
    form,
    mutationFn: (values: StaffLeaveReassignFormValues) =>
      Services.staffLeaveRequests.reassignStaffLeave(request.id, {
        level: request.current_approval_level,
        assigneeUserId: values.assignee_user_id,
        reason: values.reason,
      }),
    knownFields: STAFF_LEAVE_REASSIGN_ERROR_FIELDS,
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.module(STAFF_LEAVE_QUERY_MODULE) });
      toast.success(t("approvals.reassign.done", { name: picked?.name ?? "" }));
      onOpenChange(false);
    },
    // The request moved past the step this dialog shows: reload the queue behind it.
    onError: (error) => {
      if (error instanceof ApiError && error.status === HTTP_STATUS_CONFLICT) {
        void queryClient.invalidateQueries({
          queryKey: queryKeys.module(STAFF_LEAVE_QUERY_MODULE),
        });
      }
    },
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <FormDialogLayout
      open={open}
      onOpenChange={onOpenChange}
      title={t("approvals.reassign.title")}
      description={t("approvals.reassign.description", {
        name: request.staff_name,
        dates: leaveDates(request),
        level: request.current_approval_level,
        total: request.approvals.length,
      })}
      form={form}
      onSubmit={handleSubmit}
      formError={formError}
      isPending={isPending}
      submittingLabel={t("approvals.reassign.submitting")}
      submitLabel={t("approvals.reassign.submit")}
    >
      <FormField
        control={form.control}
        name="assignee_user_id"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("approvals.reassign.assignee")}</FormLabel>
            <StaffAccountPicker
              value={picked}
              labels={{
                choose: t("approvals.reassign.choose"),
                search: t("approvals.reassign.search"),
                searchFailed: t("approvals.reassign.searchFailed"),
              }}
              excludeUserIds={staffLeaveSelfIds(request)}
              onChange={(assignee) => {
                setPicked(assignee);
                field.onChange(assignee?.userId ?? "");
              }}
            />
            <FormMessage />
          </FormItem>
        )}
      />
      <FormField
        control={form.control}
        name="reason"
        render={({ field }) => (
          <FormItem>
            <FormLabel>{t("approvals.reassign.reason")}</FormLabel>
            <FormControl>
              <Textarea maxLength={STAFF_LEAVE_NOTE_MAX_LENGTH} {...field} />
            </FormControl>
            <FormDescription>{t("approvals.admin.noteHint")}</FormDescription>
            <FormMessage />
          </FormItem>
        )}
      />
    </FormDialogLayout>
  );
}
