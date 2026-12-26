"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { Alert, AlertDescription } from "@schoolhub/ui";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { resolveErrorMessage } from "@/lib/error-message";
import { queryKeys } from "@/lib/query-client";
import { Services, type InventoryStockAuditRecord } from "@/services";
import { STOCK_AUDITS_RESOURCE } from "@/services/modules/inventory/stock-audits/stock-audits-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

const AUDIT_ACTIONS = {
  close: (id: string) => Services.inventoryStockAudits.closeAudit(id),
  cancel: (id: string) => Services.inventoryStockAudits.cancelAudit(id),
};

export interface AuditConfirmDialogProps {
  action: keyof typeof AUDIT_ACTIONS;
  audit: InventoryStockAuditRecord;
  onOpenChange: (open: boolean) => void;
  /** Called once the server has ended it. */
  onEnded: () => void;
}

/** Ends a count: closing it asks for an adjustment per difference and says how many items nobody
 * counted, read again as others may be counting too; cancelling it changes no stock. Mounted only
 * while open. */
export function AuditConfirmDialog({
  action,
  audit,
  onOpenChange,
  onEnded,
}: AuditConfirmDialogProps) {
  const t = useTranslations("inventory.stockAudits");
  const tCommon = useTranslations("common");
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const tErrors = useTranslations("errors");
  // The page's own read, made again: closing goes by what is stored now.
  const live = useQuery({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, STOCK_AUDITS_RESOURCE, audit.id),
    queryFn: () => Services.inventoryStockAudits.fetchAudit(audit.id),
    staleTime: 0,
  });
  const isChecking = action === "close" && !live.isFetchedAfterMount;
  const uncounted = audit.item_count - audit.counted_count;

  const { error, isPending, confirm } = useConfirmAction({
    mutationFn: () => AUDIT_ACTIONS[action](audit.id),
    onSuccess: () => {
      onEnded();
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
      title={t(`${action}.title`)}
      description={t(`${action}.description`)}
      confirmLabel={t(`${action}.confirm`)}
      {...(action === "cancel" ? { variant: "destructive" as const } : {})}
      isPending={isPending}
      isConfirmDisabled={isChecking}
      error={error ?? undefined}
      onConfirm={confirm}
    >
      {isChecking && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("close.checking")}
        </p>
      )}
      {action === "close" && live.isError && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>
            {resolveErrorMessage(live.error, tErrors, t("close.checkFailed"))}
          </AlertDescription>
        </Alert>
      )}
      {action === "close" && !isChecking && uncounted > 0 && (
        <Alert variant="warning" appearance="light">
          <AlertDescription>{t("close.uncounted", { count: uncounted })}</AlertDescription>
        </Alert>
      )}
    </ResponsiveAlertDialog>
  );
}
