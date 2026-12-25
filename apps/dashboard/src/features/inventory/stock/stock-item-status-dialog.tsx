"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type StockItemRecord } from "@/services";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

export interface StockItemStatusDialogProps {
  item: StockItemRecord;
  onOpenChange: (open: boolean) => void;
}

/** Deactivates an active item, or reactivates an inactive one. A refusal shows inline and the
 * dialog stays open. Mounted only while open, so no error outlives it. */
export function StockItemStatusDialog({ item, onOpenChange }: StockItemStatusDialogProps) {
  const t = useTranslations("inventory.stock");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  // Fixed at open: a refetch must not turn the question around under the user's click.
  const [verb] = useState<"reactivate" | "deactivate">(
    item.status === "inactive" ? "reactivate" : "deactivate",
  );

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () =>
      Services.stockItems.setStockItemStatus(
        item.id,
        verb === "reactivate" ? "active" : "inactive",
      ),
    onSuccess: () => {
      invalidateInventory();
      toast.success(t(`${verb}.done`));
    },
    close: () => {
      onOpenChange(false);
    },
    // The item may have changed since it was read, so what is offered for it is read again.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t(`${verb}.title`, { name: item.name })}
      description={t(`${verb}.description`)}
      confirmLabel={t(`actions.${verb}`)}
      {...(verb === "deactivate" ? { variant: "destructive" as const } : {})}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    />
  );
}
