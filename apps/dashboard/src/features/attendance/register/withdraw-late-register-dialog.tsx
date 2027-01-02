"use client";

import { useQueryClient } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { LATE_REGISTERS_QUERY_MODULE } from "@/services/modules/late-registers/late-registers-constant";
import { STUDENT_ATTENDANCE_QUERY_MODULE } from "@/services/modules/student-attendance/student-attendance-constant";

export interface WithdrawLateRegisterDialogProps {
  lateRegisterId: string;
  onOpenChange: (open: boolean) => void;
  onWithdrawn: () => void;
}

/**
 * Takes back a register the viewer sent, so it can be filled in again. Mounted only while open,
 * and outside the notice that opens it: a decision made meanwhile removes the notice, and the
 * server's sentence about it must stay readable.
 */
export function WithdrawLateRegisterDialog({
  lateRegisterId,
  onOpenChange,
  onWithdrawn,
}: WithdrawLateRegisterDialogProps) {
  const t = useTranslations("attendance.register.late");
  const tCommon = useTranslations("common");
  const queryClient = useQueryClient();
  const reload = () => {
    for (const queryModule of [STUDENT_ATTENDANCE_QUERY_MODULE, LATE_REGISTERS_QUERY_MODULE]) {
      void queryClient.invalidateQueries({ queryKey: queryKeys.module(queryModule) });
    }
  };

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.lateRegisters.cancelLateRegister(lateRegisterId),
    onSuccess: () => {
      reload();
      toast.success(t("withdrawn"));
      onWithdrawn();
    },
    close: () => {
      onOpenChange(false);
    },
    onError: reload,
    networkMode: "always",
    describeError: (failure) =>
      failure instanceof ApiError && failure.status === 409 ? failure.message : undefined,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t("withdrawTitle")}
      description={t("withdrawDescription")}
      confirmLabel={t("withdraw")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
