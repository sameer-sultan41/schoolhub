"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services } from "@/services";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";
import type { MaintenanceDialogProps } from "./maintenance-dialogs";

/** Calls the work off for good. Mounted only while open. */
export function CancelMaintenanceDialog({ onOpenChange, job }: MaintenanceDialogProps) {
  const t = useTranslations("transport.maintenance");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const name = job.vehicle_registration_no;

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.vehicleMaintenance.cancelMaintenance(job.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("canceled", { name }));
      onOpenChange(false);
    },
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t("cancelTitle", { name })}
      description={t("cancelDescription")}
      confirmLabel={t("cancelConfirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
