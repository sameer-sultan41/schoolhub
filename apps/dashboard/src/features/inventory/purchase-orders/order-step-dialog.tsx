"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { Paths } from "@/config/paths";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { formatMoney } from "@/lib/format-decimal";
import { hasPermission } from "@/lib/permissions";
import { ApiError, Services, type PurchaseOrderRecord } from "@/services";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** The steps that only need a yes. */
const ORDER_STEPS = {
  submit: (id: string) => Services.purchaseOrders.submitPurchaseOrder(id),
  approve: (id: string) => Services.purchaseOrders.approvePurchaseOrder(id),
  order: (id: string) => Services.purchaseOrders.placePurchaseOrder(id),
};
export type OrderStep = keyof typeof ORDER_STEPS;

export function isOrderStep(value: string | null): value is OrderStep {
  return value !== null && value in ORDER_STEPS;
}

export interface OrderStepDialogProps {
  step: OrderStep;
  order: PurchaseOrderRecord;
  onOpenChange: (open: boolean) => void;
}

/** Confirms submitting, approving or placing an order. The server's refusal stays on screen;
 * when nobody can approve the order, with a pointer to where approvers are set. */
export function OrderStepDialog({ step, order, onOpenChange }: OrderStepDialogProps) {
  const t = useTranslations("inventory.purchaseOrders");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const number = order.po_no;

  const { error, failure, isPending, confirm } = useConfirmAction({
    mutationFn: () => ORDER_STEPS[step](order.id),
    onSuccess: (saved) => {
      invalidateInventory();
      const isAutoApproved = step === "submit" && saved.status === "approved";
      toast.success(t(isAutoApproved ? "submit.doneApproved" : `${step}.done`, { number }));
    },
    close: () => {
      onOpenChange(false);
    },
    // The step may have been taken, or refused for a status this page does not show yet.
    onError: invalidateInventory,
    fallbackMessage: tCommon("submitFailed"),
  });
  const hasNoApprover = failure instanceof ApiError && "approval_tier" in failure.fieldErrors();

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t(`${step}.title`, { number })}
      description={t(`${step}.intro`, { total: formatMoney(locale, order.total_amount) })}
      confirmLabel={t(`${step}.submit`)}
      onConfirm={confirm}
      isPending={isPending}
      error={error ?? undefined}
    >
      {hasNoApprover && (
        <p className="text-sm text-muted-foreground">
          {t("submit.settingsPointer")}{" "}
          {hasPermission(user, "inventory.setting.view") && (
            <Link href={Paths.INVENTORY_SETTINGS} className="text-primary underline">
              {t("submit.settingsLink")}
            </Link>
          )}
        </p>
      )}
    </ResponsiveAlertDialog>
  );
}
