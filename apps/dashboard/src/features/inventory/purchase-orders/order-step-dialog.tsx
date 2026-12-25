"use client";

import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { toast } from "sonner";

import { ResponsiveAlertDialog } from "@/components/responsive-alert-dialog";
import { Paths } from "@/config/paths";
import { ChangedRecordNote } from "@/features/inventory/shared/changed-record-note";
import { useConfirmAction } from "@/hooks/use-confirm-action";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { formatMoney } from "@/lib/format-decimal";
import { hasPermission } from "@/lib/permissions";
import { ApiError, Services, type PurchaseOrderRecord } from "@/services";
import { isOrderActionAllowed } from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useSeenOrder } from "./use-seen-order";

/** The steps that only need a yes. */
const ORDER_STEPS = {
  submit: ({ id, updated_at }: PurchaseOrderRecord) =>
    Services.purchaseOrders.submitPurchaseOrder(id, updated_at),
  approve: ({ id, updated_at }: PurchaseOrderRecord) =>
    Services.purchaseOrders.approvePurchaseOrder(id, updated_at),
  order: ({ id }: PurchaseOrderRecord) => Services.purchaseOrders.placePurchaseOrder(id),
};
export type OrderStep = keyof typeof ORDER_STEPS;

/** What the order's status has to allow for each step. */
const STEP_ACTION = { submit: "submit", approve: "decide", order: "order" } as const;

export function isOrderStep(value: string | null): value is OrderStep {
  return value !== null && value in ORDER_STEPS;
}

export interface OrderStepDialogProps {
  step: OrderStep;
  order: PurchaseOrderRecord;
  onOpenChange: (open: boolean) => void;
}

/** Confirms submitting, approving or placing an order. The server's refusal stays on screen;
 * when nobody can approve the order, with a pointer to where approvers are set. Submitting and
 * approving name the version whose total is shown: when the order changed since, nothing happens
 * until the user confirms again under the new total. */
export function OrderStepDialog({ step, order, onOpenChange }: OrderStepDialogProps) {
  const t = useTranslations("inventory.purchaseOrders");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const { seen, wasRefused, isReading, query, onError } = useSeenOrder(order);
  const isOver = wasRefused && !isReading && !isOrderActionAllowed(STEP_ACTION[step], seen.status);
  const number = order.po_no;
  const total = formatMoney(locale, seen.total_amount);

  const { error, failure, isPending, confirm } = useConfirmAction({
    mutationFn: () => ORDER_STEPS[step](seen),
    onSuccess: (saved) => {
      invalidateInventory();
      const isAutoApproved = step === "submit" && saved.status === "approved";
      toast.success(t(isAutoApproved ? "submit.doneApproved" : `${step}.done`, { number }));
    },
    close: () => {
      onOpenChange(false);
    },
    onError,
    fallbackMessage: tCommon("submitFailed"),
  });
  const hasNoApprover = failure instanceof ApiError && "approval_tier" in failure.fieldErrors();

  return (
    <ResponsiveAlertDialog
      open
      onOpenChange={onOpenChange}
      title={t(`${step}.title`, { number })}
      description={t(`${step}.intro`, { total })}
      confirmLabel={t(`${step}.submit`)}
      onConfirm={confirm}
      isPending={isPending}
      isConfirmDisabled={isReading || isOver}
      error={error ?? undefined}
    >
      {wasRefused && (
        <ChangedRecordNote
          isReading={isReading}
          query={query}
          message={t(isOver ? "changed.over" : "changed.total", { total })}
        />
      )}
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
