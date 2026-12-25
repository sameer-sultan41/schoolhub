"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { Services, type StaffLeaveRequestRecord } from "@/services";
import { useInvalidateMyLeave } from "./use-invalidate-my-leave";

export interface CancelRequestDialogProps {
  request: StaffLeaveRequestRecord;
  onOpenChange: (open: boolean) => void;
}

/**
 * Withdraws a request that has not started; its held or used days go back to the balance. A
 * refusal (it started, or was decided meanwhile) shows inline, the dialog stays open, and the
 * lists reload so the row shows its new status.
 *
 * Mounting contract: the table mounts this only while a request is picked, so every open starts
 * with no stale error.
 */
export function CancelRequestDialog({ request, onOpenChange }: CancelRequestDialogProps) {
  const t = useTranslations("hr.myLeave.cancel");
  const invalidate = useInvalidateMyLeave();

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.staffLeaveRequests.cancelStaffLeave(request.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("done"));
      onOpenChange(false);
    },
    onError: () => {
      invalidate();
    },
    fallbackMessage: t("failed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description", { type: request.leave_type_name })}
      confirmLabel={t("confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
