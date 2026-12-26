"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { transportRefusal } from "@/features/transport/shared/refusal-message";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type VehicleRecord } from "@/services";
import { TRANSPORT_QUERY_MODULE } from "@/services/shared/transport";

export interface RetireVehicleDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  vehicle: VehicleRecord;
}

/** Takes a vehicle out of the fleet for good. Any route it serves is uncovered from then on.
 * Mounted only while open, so every open starts with no stale error. */
export function RetireVehicleDialog({ open, onOpenChange, vehicle }: RetireVehicleDialogProps) {
  const t = useTranslations("transport.vehicles.retire");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateModule(TRANSPORT_QUERY_MODULE);
  const name = vehicle.registration_no;

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => Services.vehicles.retireVehicle(vehicle.id),
    onSuccess: () => {
      invalidate();
      toast.success(t("done", { name }));
      onOpenChange(false);
    },
    fallbackMessage: tCommon("submitFailed"),
    describeError: transportRefusal,
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t("title", { name })}
      description={t("description")}
      confirmLabel={t("confirm")}
      variant="destructive"
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
