"use client";

import { useTranslations } from "next-intl";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useAdmissionsAction } from "@/features/admissions/use-admissions-action";
import { Services } from "@/services";

export interface CancelInterviewDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  interviewId: string;
}

/** Cancels a scheduled interview. Mounted only while open. */
export function CancelInterviewDialog({
  open,
  onOpenChange,
  interviewId,
}: CancelInterviewDialogProps) {
  const t = useTranslations("admissions.interviews.cancelDialog");
  const { error, isPending, confirm } = useAdmissionsAction({
    run: () => Services.interviews.cancelInterview(interviewId),
    successMessage: t("done"),
    onDone: () => {
      onOpenChange(false);
    },
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title")}
      description={t("description")}
      confirmLabel={t("confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
