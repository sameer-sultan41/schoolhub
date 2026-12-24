"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";

import { reportColumn as column } from "@/components/reports/report-column";
import { AssetStatusBadge } from "@/features/inventory/assets/asset-status-badge";
import { ASSET_CONDITION_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { InventoryReportKind, InventoryReportRowOf } from "@/services";
import { ORDER_STATUS_LABEL_KEY } from "./report-labels";

/** Each kind's columns, typed on its own row. */
export type InventoryReportColumns = {
  [K in InventoryReportKind]: ColumnDef<InventoryReportRowOf<K>>[];
};

/** The columns of every inventory report. Every figure is the server's own. */
export function useReportColumns(): InventoryReportColumns {
  const t = useTranslations("inventory");
  const locale = useLocale();

  return useMemo(() => {
    const h = (key: string) => t(`reports.columns.${key}`);
    const text = (value: string) => value || EMPTY_VALUE;
    const money = (value: string | null) =>
      value === null ? EMPTY_VALUE : formatMoney(locale, value);
    const decimal = (value: string | null) =>
      value === null ? EMPTY_VALUE : formatDecimal(locale, value);
    const quantity = (value: string, unit: string) => `${formatDecimal(locale, value)} ${unit}`;
    const count = (value: number) => value.toLocaleString(locale);
    const date = (value: string | null) => (value ? formatDate(value, locale) : EMPTY_VALUE);

    type Row<K extends InventoryReportKind> = InventoryReportRowOf<K>;
    return {
      "asset-register": [
        column<Row<"asset-register">>("tag", h("assetTag"), (r) => r.asset_tag),
        column<Row<"asset-register">>("name", h("name"), (r) => r.name),
        column<Row<"asset-register">>("category", h("category"), (r) => text(r.category)),
        column<Row<"asset-register">>("campus", h("campus"), (r) => text(r.campus)),
        column<Row<"asset-register">>("status", h("status"), (r) => (
          <AssetStatusBadge status={r.status} />
        )),
        column<Row<"asset-register">>("condition", h("condition"), (r) =>
          enumLabel(t, ASSET_CONDITION_LABEL_KEY, r.condition),
        ),
        column<Row<"asset-register">>("holder", h("holder"), (r) => text(r.holder)),
        column<Row<"asset-register">>("supplier", h("supplier"), (r) => text(r.supplier)),
        column<Row<"asset-register">>("purchased", h("purchaseDate"), (r) => date(r.purchase_date)),
        column<Row<"asset-register">>("cost", h("purchaseCost"), (r) => money(r.purchase_cost)),
        column<Row<"asset-register">>("value", h("value"), (r) => money(r.value)),
      ],
      "stock-valuation": [
        column<Row<"stock-valuation">>("sku", h("sku"), (r) => r.sku),
        column<Row<"stock-valuation">>("item", h("item"), (r) => r.item),
        column<Row<"stock-valuation">>("campus", h("campus"), (r) => text(r.campus)),
        column<Row<"stock-valuation">>("quantity", h("quantity"), (r) =>
          quantity(r.quantity, r.unit),
        ),
        column<Row<"stock-valuation">>("average", h("averageCost"), (r) => money(r.average_cost)),
        column<Row<"stock-valuation">>("value", h("value"), (r) => money(r.value)),
      ],
      "stock-consumption": [
        column<Row<"stock-consumption">>("department", h("department"), (r) =>
          r.department_id === null ? t("reports.noDepartment") : r.department,
        ),
        column<Row<"stock-consumption">>("sku", h("sku"), (r) => r.sku),
        column<Row<"stock-consumption">>("item", h("item"), (r) => r.item),
        column<Row<"stock-consumption">>("campus", h("campus"), (r) => text(r.campus)),
        column<Row<"stock-consumption">>("quantity", h("quantityUsed"), (r) =>
          quantity(r.quantity, r.unit),
        ),
        column<Row<"stock-consumption">>("value", h("value"), (r) => money(r.value)),
      ],
      procurement: [
        column<Row<"procurement">>("supplier", h("supplier"), (r) => r.supplier),
        column<Row<"procurement">>("status", h("orderStatus"), (r) =>
          enumLabel(t, ORDER_STATUS_LABEL_KEY, r.status),
        ),
        column<Row<"procurement">>("orders", h("orders"), (r) => count(r.order_count)),
        column<Row<"procurement">>("ordered", h("orderedValue"), (r) => money(r.ordered_value)),
        column<Row<"procurement">>("received", h("receivedValue"), (r) => money(r.received_value)),
        column<Row<"procurement">>("outstanding", h("outstandingValue"), (r) =>
          money(r.outstanding_value),
        ),
        column<Row<"procurement">>("notBilled", h("receivedNotBilled"), (r) =>
          money(r.received_not_billed),
        ),
        column<Row<"procurement">>("lead", h("averageLeadDays"), (r) =>
          decimal(r.average_lead_days),
        ),
      ],
      "procurement-spend": [
        column<Row<"procurement-spend">>("category", h("expenseCategory"), (r) =>
          r.expense_category_id === null ? t("reports.noCategory") : r.expense_category,
        ),
        column<Row<"procurement-spend">>("ordered", h("orderedValue"), (r) =>
          money(r.ordered_value),
        ),
        column<Row<"procurement-spend">>("received", h("receivedValue"), (r) =>
          money(r.received_value),
        ),
        column<Row<"procurement-spend">>("billed", h("billedValue"), (r) => money(r.billed_value)),
      ],
      "audit-variance": [
        column<Row<"audit-variance">>("closed", h("closedOn"), (r) => date(r.closed_on)),
        column<Row<"audit-variance">>("campus", h("campus"), (r) => text(r.campus)),
        column<Row<"audit-variance">>("sku", h("sku"), (r) => r.sku),
        column<Row<"audit-variance">>("item", h("item"), (r) => r.item),
        column<Row<"audit-variance">>("expected", h("expected"), (r) =>
          decimal(r.expected_quantity),
        ),
        column<Row<"audit-variance">>("counted", h("counted"), (r) => decimal(r.counted_quantity)),
        column<Row<"audit-variance">>("variance", h("variance"), (r) => decimal(r.variance)),
        column<Row<"audit-variance">>("unitCost", h("unitCost"), (r) => money(r.unit_cost)),
        column<Row<"audit-variance">>("value", h("varianceValue"), (r) => money(r.variance_value)),
      ],
      "maintenance-cost": [
        column<Row<"maintenance-cost">>("tag", h("assetTag"), (r) => r.asset_tag),
        column<Row<"maintenance-cost">>("name", h("name"), (r) => r.name),
        column<Row<"maintenance-cost">>("category", h("category"), (r) => text(r.category)),
        column<Row<"maintenance-cost">>("campus", h("campus"), (r) => text(r.campus)),
        column<Row<"maintenance-cost">>("work", h("completedWork"), (r) => count(r.completed_work)),
        column<Row<"maintenance-cost">>("cost", h("cost"), (r) => money(r.cost)),
        column<Row<"maintenance-cost">>("tax", h("tax"), (r) => money(r.tax)),
        column<Row<"maintenance-cost">>("days", h("daysOut"), (r) =>
          decimal(r.days_out_of_service),
        ),
      ],
    };
  }, [t, locale]);
}
