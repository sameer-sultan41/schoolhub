"use client";

import { useId } from "react";
import { useTranslations } from "next-intl";
import { useFormField } from "@schoolhub/ui";

import { FieldGroup } from "@/features/inventory/shared/field-group";
import { StockItemPicker } from "@/features/inventory/shared/stock-item-picker";
import { Services, type StockItemRecord } from "@/services";
import { ORDERABLE_STOCK_RESOURCE } from "@/services/modules/inventory/stock-items/stock-items-constant";

export interface OrderLineStockItemProps {
  campusId: string;
  /** Undefined until the user is known. */
  canReadStock: boolean | undefined;
  /** The chosen stock item's name, or null while none is. */
  stockName: string | null;
  /** The items of the other lines: each is listed once per order. */
  otherItemIds: readonly string[];
  onPick: (item: StockItemRecord) => void;
}

/** A line's stock item and the button that changes it. Inside a `FormItem`: the button is described
 * by the chosen name and the field's error. */
export function OrderLineStockItem({
  campusId,
  canReadStock,
  stockName,
  otherItemIds,
  onPick,
}: OrderLineStockItemProps) {
  const t = useTranslations("inventory.purchaseOrders.lines");
  const nameId = useId();
  const { error, formMessageId } = useFormField();
  const describedBy = [stockName !== null && nameId, error && formMessageId]
    .filter(Boolean)
    .join(" ");

  return (
    <FieldGroup label={t("stockItem")}>
      {stockName !== null && (
        <p id={nameId} className="text-sm wrap-anywhere">
          {stockName}
        </p>
      )}
      {canReadStock === true && (
        <StockItemPicker
          triggerLabel={t(stockName === null ? "chooseStockItem" : "changeStockItem")}
          searchLabel={t("searchStock")}
          loadError={t("stockLoadError")}
          resource={ORDERABLE_STOCK_RESOURCE}
          params={{ campusId }}
          fetchItems={(search) => Services.stockItems.fetchOrderableStockItems(campusId, search)}
          hintOf={(item) => [item.sku, item.unit].filter(Boolean).join(" · ")}
          excludeIds={otherItemIds}
          onPick={onPick}
          closeOnPick
          aria-describedby={describedBy || undefined}
          aria-invalid={error !== undefined}
        />
      )}
      {canReadStock === false && (
        <p className="text-sm text-muted-foreground">{t("stockNoAccess")}</p>
      )}
    </FieldGroup>
  );
}
