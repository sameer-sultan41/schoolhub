"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { UseFormReturn } from "react-hook-form";
import { Button } from "@schoolhub/ui";
import { Trash2 } from "lucide-react";

import { FormSelectField } from "@/components/form-select-field";
import { FormTextField } from "@/components/form-text-field";
import type { AssetLookup } from "@/features/inventory/assets/use-asset-lookups";
import { LookupGate } from "@/features/inventory/shared/lookup-gate";
import { withStoredOption } from "@/features/inventory/shared/stored-option";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatMoney } from "@/lib/format-decimal";
import type { PurchaseOrderLineRecord } from "@/services";
import { PURCHASE_LINE_DESCRIPTION_MAX } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import { lineTotal } from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";
import type {
  PurchaseOrderFormValues,
  PurchaseOrderLineFormValues,
} from "@/services/modules/inventory/purchase-orders/purchase-orders.schema";

type LineLookup = Pick<AssetLookup, "canRead" | "query" | "options">;

export interface OrderLineRowProps {
  form: UseFormReturn<PurchaseOrderFormValues>;
  index: number;
  row: PurchaseOrderLineFormValues;
  stock: LineLookup;
  categories: LineLookup & Pick<AssetLookup, "isTruncated">;
  /** The saved line naming the same item or category, for its name. */
  stored: PurchaseOrderLineRecord | undefined;
  onRemove: () => void;
}

/** One line: what to buy, how many, at what price, and what that comes to. */
export function OrderLineRow({
  form,
  index,
  row,
  stock,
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
  const unavailable = t("assets.unavailable");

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
                  stored?.asset_category_name ?? unavailable,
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
          <LookupGate
            label={t("purchaseOrders.lines.stockItem")}
            canRead={stock.canRead}
            noAccess={t("purchaseOrders.lines.stockNoAccess")}
            loadError={t("purchaseOrders.lines.stockLoadError")}
            query={stock.query}
          >
            <FormSelectField
              form={form}
              name={`lines.${index}.stock_item_id`}
              label={t("purchaseOrders.lines.stockItem")}
              placeholder={t("purchaseOrders.lines.chooseStockItem")}
              options={withStoredOption(
                stock.options,
                row.stock_item_id,
                stored?.stock_item_name ?? unavailable,
              )}
            />
          </LookupGate>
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
