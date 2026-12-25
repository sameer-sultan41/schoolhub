"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { ApiError, Services, type AssetMaintenanceRecord } from "@/services";
import { useInvalidateMaintenance } from "./use-invalidate-maintenance";

/** The actions that need no more than a yes, and what each calls. */
const CONFIRM_ACTIONS = {
  start: (id: string) => Services.assetMaintenance.startMaintenance(id),
  cancel: (id: string) => Services.assetMaintenance.cancelMaintenance(id),
  postExpense: (id: string) => Services.assetMaintenance.postMaintenanceExpense(id),
};
export type MaintenanceConfirmAction = keyof typeof CONFIRM_ACTIONS;

/** The API's refusal of an expense while the school has finance off. */
const FINANCE_DISABLED_CODE = "finance_disabled";

export interface MaintenanceConfirmDialogProps {
  action: MaintenanceConfirmAction;
  record: AssetMaintenanceRecord;
  onOpenChange: (open: boolean) => void;
}

/** Confirms a start, a cancellation or an expense; the server's refusal shows inline. */
export function MaintenanceConfirmDialog({
  action,
  record,
  onOpenChange,
}: MaintenanceConfirmDialogProps) {
  const t = useTranslations("inventory.maintenance");
  const tCommon = useTranslations("common");
  const invalidate = useInvalidateMaintenance();
  const { asset_tag: tag } = record;

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => CONFIRM_ACTIONS[action](record.id),
    onSuccess: () => {
      invalidate();
      toast.success(t(`${action}.done`, { tag }));
    },
    close: () => {
      onOpenChange(false);
    },
    // The record may have moved on since it was read, so what is offered for it is read again.
    onError: invalidate,
    fallbackMessage: tCommon("submitFailed"),
    describeError: (refusal) =>
      refusal instanceof ApiError && refusal.code === FINANCE_DISABLED_CODE
        ? t("postExpense.financeOff")
        : undefined,
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t(`${action}.title`, { tag })}
      description={t(`${action}.intro`)}
      confirmLabel={t(`actions.${action}`)}
      onConfirm={confirm}
      isPending={isPending}
      error={error ?? undefined}
      variant={action === "cancel" ? "destructive" : undefined}
    />
  );
}
