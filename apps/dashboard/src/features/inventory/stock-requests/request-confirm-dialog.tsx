"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type StockRequestRecord } from "@/services";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { RequestLines } from "./request-lines";

const REQUEST_ACTIONS = {
  approve: (id: string) => Services.stockRequests.approveRequest(id),
  cancel: (id: string) => Services.stockRequests.cancelRequest(id),
};

export interface RequestConfirmDialogProps {
  action: keyof typeof REQUEST_ACTIONS;
  request: StockRequestRecord;
  onOpenChange: (open: boolean) => void;
}

/** Approves a request, or cancels the viewer's own, over what it asks for. A refusal shows inline
 * and the dialog stays open. Mounted only while open. */
export function RequestConfirmDialog({ action, request, onOpenChange }: RequestConfirmDialogProps) {
  const t = useTranslations("inventory.stockRequests");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => REQUEST_ACTIONS[action](request.id),
    onSuccess: () => {
      invalidateInventory();
      toast.success(t(`${action}.done`));
    },
    close: () => {
      onOpenChange(false);
    },
    // The write may be stored although its answer was lost.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t(`${action}.title`, { name: request.requested_by_staff_name })}
      description={t(`${action}.description`)}
      confirmLabel={t(`${action}.confirm`)}
      {...(action === "cancel" ? { variant: "destructive" as const } : {})}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    >
      <div className="max-h-64 overflow-y-auto">
        <RequestLines items={request.items} />
      </div>
    </ResponsiveAlertDialog>
  );
}
