"use client";

import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { formatDate, todayIsoDate } from "@/lib/helpers";
import { Services, type AssignmentRecord } from "@/services";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

export interface DecideRequestDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  request: AssignmentRecord;
}

/** Confirms an approval, with the day the ride will really start: a request approved late starts
 * that day. Mounted only while open. */
export function ApproveRequestDialog({ open, onOpenChange, request }: DecideRequestDialogProps) {
  const t = useTranslations("transport.requests");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const ride = {
    name: request.student_name,
    route: request.route_name,
    date: formatDate(request.start_date, locale),
  };
  const isLate = request.start_date < todayIsoDate();

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.transportAssignments.approveAssignment(request.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("approved", { name: ride.name }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
    // Someone else may have decided it: the queue is out of date.
    onError: invalidate,
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("approveTitle", { name: ride.name })}
      description={isLate ? t("approveLate", ride) : t("approveDescription", ride)}
      confirmLabel={t("approve")}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    >
      {request.replaces_id !== null && <p className="text-sm">{t("approveReplaces")}</p>}
    </ResponsiveAlertDialog>
  );
}
