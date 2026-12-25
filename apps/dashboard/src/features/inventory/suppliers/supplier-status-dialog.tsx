"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type SupplierRecord } from "@/services";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface SupplierStatusDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  record: SupplierRecord;
}

/** Deactivates an active supplier, or reactivates an inactive one. A refusal shows inline and the
 * dialog stays open. Mounted only while open, so no error outlives it. */
export function SupplierStatusDialog({ open, onOpenChange, record }: SupplierStatusDialogProps) {
  const t = useTranslations("inventory.suppliers");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const verb = record.status === "inactive" ? "reactivate" : "deactivate";

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () =>
      Services.suppliers.setSupplierStatus(
        record.id,
        verb === "reactivate" ? "active" : "inactive",
      ),
    onSuccess: () => {
      invalidateInventory();
      toast.success(t(`${verb}.done`));
    },
    close: () => {
      onOpenChange(false);
    },
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open={open}
      onOpenChange={onOpenChange}
      title={t(`${verb}.title`, { name: record.name })}
      description={t(`${verb}.description`)}
      confirmLabel={t(`${verb}.confirm`)}
      {...(verb === "deactivate" ? { variant: "destructive" as const } : {})}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
