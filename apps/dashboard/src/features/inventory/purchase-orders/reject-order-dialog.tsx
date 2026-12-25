"use client";

import { useTranslations } from "next-intl";

import { ReasonDialog } from "@/features/fees/shared/reason-dialog";
import { ChangedRecordNote } from "@/features/inventory/shared/changed-record-note";
import { Services, type PurchaseOrderRecord } from "@/services";
import { PURCHASE_ORDER_REASON_MAX } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import { isOrderActionAllowed } from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useSeenOrder } from "./use-seen-order";

const NOTE_FIELDS = ["reason"] as const;

export interface RejectOrderDialogProps {
  order: PurchaseOrderRecord;
  onOpenChange: (open: boolean) => void;
}

/** Sends the order back to draft with a note. Refused when the order changed since it was opened:
 * the note stays, and is sent again only once the order was read again. */
export function RejectOrderDialog({ order, onOpenChange }: RejectOrderDialogProps) {
  const t = useTranslations("inventory.purchaseOrders");
  const { seen, wasRefused, isReading, query, onError } = useSeenOrder(order);
  const isOver = wasRefused && !isReading && !isOrderActionAllowed("decide", seen.status);
  const number = order.po_no;

  return (
    <ReasonDialog
      open
      onOpenChange={onOpenChange}
      title={t("reject.title", { number })}
      intro={t("reject.intro")}
      reasonLabel={t("reject.reason")}
      reasonMax={PURCHASE_ORDER_REASON_MAX}
      submitLabel={t("reject.submit")}
      doneMessage={t("reject.done", { number })}
      queryModule={INVENTORY_QUERY_MODULE}
      onError={onError}
      action={(note) => Services.purchaseOrders.rejectPurchaseOrder(seen.id, note, seen.updated_at)}
      knownFields={NOTE_FIELDS}
      submitDisabled={isReading || isOver}
      notice={
        wasRefused && (
          <ChangedRecordNote
            isReading={isReading}
            query={query}
            message={t(isOver ? "changed.over" : "changed.reject")}
          />
        )
      }
    />
  );
}
