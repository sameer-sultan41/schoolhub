"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useWatch, type UseFieldArrayReturn, type UseFormReturn } from "react-hook-form";
import { Button } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { useAssetLookups } from "@/features/inventory/assets/use-asset-lookups";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import type { PurchaseOrderItemType, PurchaseOrderLineRecord } from "@/services";
import { PURCHASE_ORDER_LINES_MAX } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import {
  emptyOrderLine,
  orderTotals,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import type { PurchaseOrderFormValues } from "@/services/modules/inventory/purchase-orders/purchase-orders.schema";
import { OrderLineRow } from "./order-line-row";
import { OrderTotals } from "./order-totals";

export interface OrderLinesFieldProps {
  form: UseFormReturn<PurchaseOrderFormValues>;
  /** The `lines` field array; the form owns it, since changing the campus empties part of it. */
  lines: UseFieldArrayReturn<PurchaseOrderFormValues, "lines">;
  campusId: string;
  /** The draft's saved lines: they name what was chosen before the form was opened. */
  storedLines: readonly PurchaseOrderLineRecord[];
}

/** The order's lines, stock items and assets, and the totals they make. The totals are for the
 * reader only: the server works out its own. */
export function OrderLinesField({ form, lines, campusId, storedLines }: OrderLinesFieldProps) {
  const t = useTranslations("inventory.purchaseOrders.lines");
  const tAssets = useTranslations("inventory.assets");
  const { data: user } = useCurrentUser();
  const { categories } = useAssetLookups();
  const [rows, taxAmount] = useWatch({ control: form.control, name: ["lines", "tax_amount"] });

  const canReadStock = hasPermission(user, "inventory.stock-item.view");
  /** By item id: the form keeps the id alone, and a later search no longer lists the item. */
  const [pickedNames, setPickedNames] = useState<Readonly<Record<string, string>>>({});

  function stockNameOf(itemId: string): string | null {
    if (itemId === "") return null;
    const saved = storedLines.find((line) => line.stock_item_id === itemId);
    const savedName = saved?.unit
      ? t("stockOption", { name: saved.stock_item_name ?? "", unit: saved.unit })
      : saved?.stock_item_name;
    return pickedNames[itemId] ?? savedName ?? tAssets("unavailable");
  }

  const isFull = lines.fields.length >= PURCHASE_ORDER_LINES_MAX;
  const add = (itemType: PurchaseOrderItemType) => () => {
    lines.append(emptyOrderLine(itemType));
  };

  let stockHint: string | null = null;
  if (user && !canReadStock) stockHint = t("stockNoAccess");
  else if (campusId === "") stockHint = t("chooseCampusFirst");

  return (
    <div className="space-y-3">
      <div>
        <h3 className="text-sm font-medium">{t("title")}</h3>
        <p className="text-sm text-muted-foreground">
          {t("hint", { max: PURCHASE_ORDER_LINES_MAX })}
        </p>
      </div>
      {lines.fields.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("empty")}</p>
      ) : (
        <ol className="space-y-3">
          {lines.fields.map((field, index) => {
            const row = rows[index] ?? field;
            return (
              <OrderLineRow
                key={field.id}
                form={form}
                index={index}
                row={row}
                campusId={campusId}
                canReadStock={user ? canReadStock : undefined}
                stockName={stockNameOf(row.stock_item_id)}
                otherItemIds={rows
                  .filter((_other, position) => position !== index)
                  .map((other) => other.stock_item_id)}
                onPickStock={(item) => {
                  const name = t("stockOption", { name: item.name, unit: item.unit });
                  setPickedNames((names) => ({ ...names, [item.id]: name }));
                }}
                categories={categories}
                stored={storedLines.find(
                  (line) =>
                    line.item_type === "asset" && line.asset_category_id === row.asset_category_id,
                )}
                onRemove={() => {
                  lines.remove(index);
                }}
              />
            );
          })}
        </ol>
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isFull || campusId === "" || !canReadStock}
          onClick={add("stock_item")}
        >
          <Plus aria-hidden="true" />
          {t("addStock")}
        </Button>
        <Button type="button" variant="outline" size="sm" disabled={isFull} onClick={add("asset")}>
          <Plus aria-hidden="true" />
          {t("addAsset")}
        </Button>
      </div>
      {stockHint && <p className="text-sm text-muted-foreground">{stockHint}</p>}
      <OrderTotals totals={orderTotals({ lines: rows, tax_amount: taxAmount })} />
    </div>
  );
}
