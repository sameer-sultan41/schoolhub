"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { Ban, Check, PackageCheck, PackageMinus, Pencil, Send, Truck, X } from "lucide-react";

import { ReasonDialog } from "@/features/fees/shared/reason-dialog";
import { PortalDownloadButton } from "@/features/portal/portal-download-button";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { saveBlob } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type PurchaseOrderRecord } from "@/services";
import { PURCHASE_ORDER_REASON_MAX } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import {
  canDecideOrder,
  isOrderActionAllowed,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { isOrderStep, OrderStepDialog, type OrderStep } from "./order-step-dialog";
import { OrderFormDialog } from "./order-form-dialog";
import { ReceiveOrderDialog } from "./receive-order-dialog";
import { useReceiveOutcome } from "./use-receive-outcome";

/** The actions that ask for a note or a reason, and what each sends. */
const REASON_ACTIONS = {
  reject: (id: string, note: string) => Services.purchaseOrders.rejectPurchaseOrder(id, note),
  cancel: (id: string, reason: string) => Services.purchaseOrders.cancelPurchaseOrder(id, reason),
  close: (id: string, reason: string) => Services.purchaseOrders.closePurchaseOrder(id, reason),
};
type ReasonAction = keyof typeof REASON_ACTIONS;
type OpenDialog = "edit" | "receive" | OrderStep | ReasonAction | null;

const REASON_FIELDS = ["reason"] as const;

/** The order page's actions, each shown only to its key and from a status that allows it. */
export function OrderActions({ order }: { order: PurchaseOrderRecord }) {
  const t = useTranslations("inventory.purchaseOrders");
  const tCommon = useTranslations("common");
  const { data: user } = useCurrentUser();
  const [dialog, setDialog] = useState<OpenDialog>(null);
  const receiveOutcome = useReceiveOutcome(order.id);
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);

  const canUpdate = hasPermission(user, "inventory.purchase-order.update");
  const canReceive = hasPermission(user, "inventory.purchase-order.receive");
  const canDecide = canDecideOrder(order, user);

  const number = order.po_no;
  const reasonAction =
    dialog !== null && dialog in REASON_ACTIONS ? (dialog as ReasonAction) : null;
  const onOpenChange = (open: boolean) => {
    if (!open) setDialog(null);
  };
  const open = (next: OpenDialog) => () => {
    setDialog(next);
  };

  return (
    <>
      {isOrderActionAllowed("print", order.status) && (
        <PortalDownloadButton
          label={t("actions.downloadPdf")}
          failedMessage={t("actions.pdfFailed")}
          download={async () => {
            saveBlob(
              await Services.purchaseOrders.downloadPurchaseOrder(order.id),
              `${number}.pdf`,
            );
          }}
        />
      )}
      {canUpdate && isOrderActionAllowed("edit", order.status) && (
        <Button variant="outline" onClick={open("edit")}>
          <Pencil aria-hidden="true" />
          {tCommon("edit")}
        </Button>
      )}
      {canUpdate && isOrderActionAllowed("submit", order.status) && (
        <Button variant="primary" onClick={open("submit")}>
          <Send aria-hidden="true" />
          {t("actions.submit")}
        </Button>
      )}
      {canDecide && (
        <>
          <Button variant="outline" onClick={open("reject")}>
            <X aria-hidden="true" />
            {t("actions.reject")}
          </Button>
          <Button variant="primary" onClick={open("approve")}>
            <Check aria-hidden="true" />
            {t("actions.approve")}
          </Button>
        </>
      )}
      {canUpdate && isOrderActionAllowed("order", order.status) && (
        <Button variant="primary" onClick={open("order")}>
          <Truck aria-hidden="true" />
          {t("actions.order")}
        </Button>
      )}
      {canReceive && isOrderActionAllowed("receive", order.status) && (
        <Button variant="primary" onClick={open("receive")}>
          <PackageCheck aria-hidden="true" />
          {t("actions.receive")}
        </Button>
      )}
      {canUpdate && isOrderActionAllowed("close", order.status) && (
        <Button variant="outline" onClick={open("close")}>
          <PackageMinus aria-hidden="true" />
          {t("actions.close")}
        </Button>
      )}
      {canUpdate && isOrderActionAllowed("cancel", order.status) && (
        <Button variant="destructive" onClick={open("cancel")}>
          <Ban aria-hidden="true" />
          {t("actions.cancel")}
        </Button>
      )}
      {dialog === "edit" && <OrderFormDialog onOpenChange={onOpenChange} record={order} />}
      {dialog === "receive" && (
        <ReceiveOrderDialog order={order} outcome={receiveOutcome} onOpenChange={onOpenChange} />
      )}
      {isOrderStep(dialog) && (
        <OrderStepDialog key={dialog} step={dialog} order={order} onOpenChange={onOpenChange} />
      )}
      {reasonAction && (
        <ReasonDialog
          open
          onOpenChange={onOpenChange}
          title={t(`${reasonAction}.title`, { number })}
          intro={t(`${reasonAction}.intro`)}
          reasonLabel={t(`${reasonAction}.reason`)}
          reasonMax={PURCHASE_ORDER_REASON_MAX}
          submitLabel={t(`${reasonAction}.submit`)}
          doneMessage={t(`${reasonAction}.done`, { number })}
          queryModule={INVENTORY_QUERY_MODULE}
          onError={invalidateInventory}
          action={(reason) => REASON_ACTIONS[reasonAction](order.id, reason)}
          knownFields={REASON_FIELDS}
        />
      )}
    </>
  );
}
