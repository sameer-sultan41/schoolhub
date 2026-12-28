"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { Button, FormField, FormItem } from "@schoolhub/ui";
import { Trash2 } from "lucide-react";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import type { AssetLookup } from "@/features/inventory/assets/use-asset-lookups";
import { FieldGroup } from "@/features/inventory/shared/field-group";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { StockItemPicker } from "@/features/inventory/shared/stock-item-picker";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatMoney } from "@/lib/format-decimal";
import { Services, type PurchaseOrderLineRecord, type StockItemRecord } from "@/services";
import { PURCHASE_LINE_DESCRIPTION_MAX } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import { lineTotal } from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import type {
  PurchaseOrderFormValues,
  PurchaseOrderLineFormValues,
} from "@/services/modules/inventory/purchase-orders/purchase-orders.schema";
import { ORDERABLE_STOCK_RESOURCE } from "@/services/modules/inventory/stock-items/stock-items-constant";

export interface OrderLineRowProps {
  form: UseFormReturn<PurchaseOrderFormValues>;
  index: number;
  row: PurchaseOrderLineFormValues;
  campusId: string;
  /** Undefined until the user is known. */
  canReadStock: boolean | undefined;
  /** The chosen stock item's name, or null while none is. */
  stockName: string | null;
  /** The items of the other lines: each is listed once per order. */
  otherItemIds: readonly string[];
  onPickStock: (item: StockItemRecord) => void;
  categories: Pick<AssetLookup, "canRead" | "query" | "options" | "isTruncated">;
  /** The saved line naming the same category, for its name. */
  stored: PurchaseOrderLineRecord | undefined;
  onRemove: () => void;
}

/** One line: what to buy, how many, at what price, and what that comes to. */
export function OrderLineRow({
  form,
  index,
  row,
  campusId,
  canReadStock,
  stockName,
  otherItemIds,
  onPickStock,
  categories,
  stored,
  onRemove,
}: OrderLineRowProps) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const titleId = useId();
  const number = index + 1;
  const isAsset = row.item_type === "asset";
  const total = lineTotal(row);
  const removeLabel = t("purchaseOrders.lines.remove", { index: number });

  return (
    <li>
      <div
        role="group"
        aria-labelledby={titleId}
        className="space-y-3 rounded-md border border-border p-3"
      >
        <div className="flex items-center justify-between gap-2">
          <p id={titleId} className="text-sm font-medium">
            {t(`purchaseOrders.lines.row.${row.item_type}`, { index: number })}
          </p>
          <Button
            type="button"
            variant="ghost"
            mode="icon"
            size="sm"
            aria-label={removeLabel}
            title={removeLabel}
            onClick={onRemove}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </Button>
        </div>
        {isAsset ? (
          <>
            <LookupGate
              label={t("purchaseOrders.lines.assetCategory")}
              canRead={categories.canRead}
              noAccess={t("assets.lookups.category.noAccess")}
              loadError={t("assets.lookups.category.loadError")}
              query={categories.query}
            >
              <FormSelectField
                form={form}
                name={`lines.${index}.asset_category_id`}
                label={t("purchaseOrders.lines.assetCategory")}
                placeholder={t("purchaseOrders.lines.chooseCategory")}
                options={withStoredOption(
                  categories.options,
                  row.asset_category_id,
                  stored?.asset_category_name ?? t("assets.unavailable"),
                )}
                description={
                  categories.isTruncated
                    ? t("assets.form.categoriesTruncated", { count: categories.options.length })
                    : undefined
                }
              />
            </LookupGate>
            <FormTextField
              form={form}
              name={`lines.${index}.description`}
              label={t("purchaseOrders.lines.description")}
              maxLength={PURCHASE_LINE_DESCRIPTION_MAX}
            />
          </>
        ) : (
          <FormField
            control={form.control}
            name={`lines.${index}.stock_item_id`}
            render={({ field }) => (
              <FormItem>
                <FieldGroup label={t("purchaseOrders.lines.stockItem")}>
                  {stockName !== null && <p className="text-sm wrap-anywhere">{stockName}</p>}
                  {canReadStock === true && (
                    <StockItemPicker
                      triggerLabel={t(
                        stockName === null
                          ? "purchaseOrders.lines.chooseStockItem"
                          : "purchaseOrders.lines.changeStockItem",
                      )}
                      searchLabel={t("purchaseOrders.lines.searchStock")}
                      loadError={t("purchaseOrders.lines.stockLoadError")}
                      resource={ORDERABLE_STOCK_RESOURCE}
                      params={{ campusId }}
                      fetchItems={(search) =>
                        Services.stockItems.fetchOrderableStockItems(campusId, search)
                      }
                      hintOf={(item) => [item.sku, item.unit].filter(Boolean).join(" · ")}
                      excludeIds={otherItemIds}
                      onPick={(item) => {
                        onPickStock(item);
                        field.onChange(item.id);
                      }}
                      closeOnPick
                    />
                  )}
                  {canReadStock === false && (
                    <p className="text-sm text-muted-foreground">
                      {t("purchaseOrders.lines.stockNoAccess")}
                    </p>
                  )}
                </FieldGroup>
              </FormItem>
            )}
          />
        )}
        <div className="grid grid-cols-2 gap-3">
          <FormTextField
            form={form}
            name={`lines.${index}.quantity`}
            label={t("purchaseOrders.lines.quantity")}
            inputMode={isAsset ? "numeric" : "decimal"}
          />
          <FormTextField
            form={form}
            name={`lines.${index}.unit_price`}
            label={t("purchaseOrders.lines.unitPrice")}
            inputMode="decimal"
          />
        </div>
        <p className="text-sm text-muted-foreground tabular-nums">
          {t("purchaseOrders.lines.lineTotal", {
            amount: total === null ? EMPTY_VALUE : formatMoney(locale, total),
          })}
        </p>
      </div>
    </li>
  );
}
