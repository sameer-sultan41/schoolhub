"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { Services, type StockAuditRecord } from "@/services";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

const AUDIT_ACTIONS = {
  close: (id: string) => Services.stockAudits.closeAudit(id),
  cancel: (id: string) => Services.stockAudits.cancelAudit(id),
};

export interface AuditConfirmDialogProps {
  action: keyof typeof AUDIT_ACTIONS;
  audit: StockAuditRecord;
  onOpenChange: (open: boolean) => void;
}

/** Ends a count: closing it asks for an adjustment per difference and says how many items nobody
 * counted; cancelling it changes no stock. Mounted only while open. */
export function AuditConfirmDialog({ action, audit, onOpenChange }: AuditConfirmDialogProps) {
  const t = useTranslations("inventory.stockAudits");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const uncounted = audit.item_count - audit.counted_count;

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => AUDIT_ACTIONS[action](audit.id),
    onSuccess: () => {
      invalidateInventory();
      toast.success(t(`${action}.done`));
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
      title={t(`${action}.title`)}
      description={t(`${action}.description`)}
      confirmLabel={t(`${action}.confirm`)}
      {...(action === "cancel" ? { variant: "destructive" as const } : {})}
      isPending={isPending}
      error={error ?? undefined}
      onConfirm={confirm}
    >
      {action === "close" && uncounted > 0 && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("close.uncounted", { count: uncounted })}</AlertDescription>
        </Alert>
      )}
    </ResponsiveAlertDialog>
  );
}
