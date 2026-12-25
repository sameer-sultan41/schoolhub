"use client";

import { useMemo, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";
import { ClipboardCheck, Eye } from "lucide-react";

import { RowIconButton } from "@/features/admissions/row-icon-button";
import { ADJUSTMENT_KIND_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { CampusName } from "@/features/inventory/shared/lookup-names";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDateTime } from "@/lib/helpers";
import type { StockAdjustmentRecord } from "@/services";
import { ADJUSTMENTS_ACTIONS_COLUMN_ID } from "@/services/modules/inventory/stock-adjustments/stock-adjustments-constant";
import { isDecidableBy } from "@/services/modules/inventory/stock-adjustments/stock-adjustments-helper";
import { AdjustmentStatusBadge } from "./adjustment-status-badge";
import { SignedQuantity } from "@/features/inventory/shared/signed-quantity";

export interface AdjustmentColumnOptions {
  canApprove: boolean;
  userId: string | undefined;
  /** `useCallback`-stable, as the columns are memoized on it. */
  onOpen: (adjustment: StockAdjustmentRecord) => void;
}

/** The adjustments' columns; the sortable ids are `ADJUSTMENTS_SORT_FIELD`'s keys. The row action
 * reads "Review" only where the viewer may decide. */
export function useAdjustmentColumns({
  canApprove,
  userId,
  onOpen,
}: AdjustmentColumnOptions): ColumnDef<StockAdjustmentRecord>[] {
  const t = useTranslations("inventory");
  const locale = useLocale();

  return useMemo<ColumnDef<StockAdjustmentRecord>[]>(() => {
    const text = (
      id: string,
      title: string,
      value: (adjustment: StockAdjustmentRecord) => ReactNode,
    ): ColumnDef<StockAdjustmentRecord> => ({
      id,
      enableSorting: false,
      header: () => title,
      cell: ({ row }) => value(row.original),
      meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
    });
    const date = (
      id: "created_at" | "decided_at",
      title: string,
    ): ColumnDef<StockAdjustmentRecord> => ({
      id,
      accessorKey: id,
      header: ({ column }) => <DataGridColumnHeader column={column} title={title} />,
      cell: ({ row }) => {
        const value = row.original[id];
        return value ? formatDateTime(value, locale) : EMPTY_VALUE;
      },
      meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
    });

    return [
      text("item", t("stockAdjustments.columns.item"), (row) => row.stock_item_name),
      text("campus", t("stockAdjustments.columns.campus"), (row) => (
        <CampusName id={row.campus_id} />
      )),
      text("kind", t("stockAdjustments.columns.kind"), (row) =>
        enumLabel(t, ADJUSTMENT_KIND_LABEL_KEY, row.kind),
      ),
      text("change", t("stockAdjustments.columns.change"), (row) => (
        <SignedQuantity value={row.quantity_delta} unit={row.unit} />
      )),
      text("reason", t("stockAdjustments.columns.reason"), (row) => (
        <span className="block max-w-64 truncate">{row.reason}</span>
      )),
      text("status", t("stockAdjustments.columns.status"), (row) => (
        <AdjustmentStatusBadge status={row.status} />
      )),
      date("created_at", t("stockAdjustments.columns.requestedAt")),
      date("decided_at", t("stockAdjustments.columns.decidedAt")),
      {
        id: ADJUSTMENTS_ACTIONS_COLUMN_ID,
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">{t("stockAdjustments.columns.actions")}</span>,
        cell: ({ row }) => {
          const canDecide = canApprove && isDecidableBy(row.original, userId);
          return (
            <RowIconButton
              label={t(`stockAdjustments.actions.${canDecide ? "review" : "view"}`, {
                name: row.original.stock_item_name,
              })}
              icon={canDecide ? ClipboardCheck : Eye}
              onClick={() => {
                onOpen(row.original);
              }}
            />
          );
        },
        meta: {
          headerTitle: t("stockAdjustments.columns.actions"),
          skeleton: <Skeleton className="h-8 w-8" />,
        },
      },
    ];
  }, [t, locale, canApprove, userId, onOpen]);
}
