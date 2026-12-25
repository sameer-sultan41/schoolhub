"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { useWatch, type UseFieldArrayReturn, type UseFormReturn } from "react-hook-form";
import { Button } from "@schoolhub/ui";
import { Plus } from "lucide-react";

import { useAssetLookups } from "@/features/inventory/assets/use-asset-lookups";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type PurchaseOrderItemType, type PurchaseOrderLineRecord } from "@/services";
import { PURCHASE_ORDER_LINES_MAX } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import {
  emptyOrderLine,
  orderTotals,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import type { PurchaseOrderFormValues } from "@/services/modules/inventory/purchase-orders/purchase-orders.schema";
import { ORDERABLE_STOCK_RESOURCE } from "@/services/modules/inventory/stock-items/stock-items-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { OrderLineRow } from "./order-line-row";
import { OrderTotals } from "./order-totals";

export interface OrderLinesFieldProps {
  form: UseFormReturn<PurchaseOrderFormValues>;
  /** The `lines` field array; the form owns it, since changing the campus empties part of it. */
  lines: UseFieldArrayReturn<PurchaseOrderFormValues, "lines">;
  campusId: string;
  /** The draft's saved lines: they name an item the lookups no longer offer. */
  storedLines: readonly PurchaseOrderLineRecord[];
}

/** The order's lines, stock items and assets, and the totals they make. The totals are for the
 * reader only: the server works out its own. */
export function OrderLinesField({ form, lines, campusId, storedLines }: OrderLinesFieldProps) {
  const t = useTranslations("inventory.purchaseOrders.lines");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const { categories } = useAssetLookups();
  const [rows, taxAmount] = useWatch({ control: form.control, name: ["lines", "tax_amount"] });

  const canReadStock = hasPermission(user, "inventory.stock-item.view");
  const stock = useQuery({
    queryKey: queryKeys.list(INVENTORY_QUERY_MODULE, ORDERABLE_STOCK_RESOURCE, { campusId }),
    queryFn: () => Services.stockItems.fetchOrderableStockItems(campusId),
    enabled: canReadStock && campusId !== "",
  });
  const stockOptions = useMemo(
    () =>
      (stock.data?.items ?? []).map((item) => ({
        id: item.id,
        name: t("stockOption", { name: item.name, unit: item.unit }),
      })),
    [stock.data, t],
  );

  const chosenIds = new Set(rows.map((row) => row.stock_item_id));
  const isFull = lines.fields.length >= PURCHASE_ORDER_LINES_MAX;
  const add = (itemType: PurchaseOrderItemType) => () => {
    lines.append(emptyOrderLine(itemType));
  };

  let stockHint: string | null = null;
  if (user && !canReadStock) stockHint = t("stockNoAccess");
  else if (campusId === "") stockHint = t("chooseCampusFirst");
  else if (stock.data?.isTruncated) {
    stockHint = t("stockTruncated", { count: stock.data.items.length.toLocaleString(locale) });
  }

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
                stock={{
                  canRead: canReadStock,
                  query: stock,
                  // Each item once per order: another line's choice is not offered here.
                  options: stockOptions.filter(
                    (option) => option.id === row.stock_item_id || !chosenIds.has(option.id),
                  ),
                }}
                categories={categories}
                stored={storedLines.find(
                  (line) =>
                    line.item_type === row.item_type &&
                    (line.stock_item_id ?? line.asset_category_id) ===
                      (row.stock_item_id || row.asset_category_id),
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
