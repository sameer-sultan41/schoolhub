"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";
import { Pencil } from "lucide-react";

import { Paths } from "@/config/paths";
import { RowIconButton } from "@/features/admissions/row-icon-button";
import { CampusName, CategoryName } from "@/features/inventory/shared/lookup-names";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import type { StockItemRecord } from "@/services";
import { STOCK_ITEMS_ACTIONS_COLUMN_ID } from "@/services/modules/inventory/stock-items/stock-items-constant";
import { LowStockBadge, StockItemStatusBadge } from "./stock-item-badges";

export interface StockColumnOptions {
  /** `useCallback`-stable, as the columns are memoized on it. */
  onEdit: (record: StockItemRecord) => void;
}

/** The stock list's columns; the sortable ids are `STOCK_ITEMS_SORT_FIELD`'s keys. */
export function useStockColumns({
  onEdit,
}: StockColumnOptions): ColumnDef<StockItemRecord>[] {
  const t = useTranslations("inventory.stock");
  const locale = useLocale();

  return useMemo<ColumnDef<StockItemRecord>[]>(() => {
    const column = (
      id: string,
      title: string,
      cell: (record: StockItemRecord) => ReactNode,
      isSortable = false,
    ): ColumnDef<StockItemRecord> => ({
      id,
      ...(isSortable ? { accessorKey: id } : { enableSorting: false }),
      header: ({ column: header }) =>
        isSortable ? <DataGridColumnHeader column={header} title={title} /> : title,
      cell: ({ row }) => cell(row.original),
      meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
    });

    return [
      column(
        "name",
        t("columns.name"),
        (record) => (
          <Link
            href={Paths.INVENTORY_STOCK_ITEM(record.id)}
            className="font-medium text-primary hover:underline"
          >
            {record.name}
          </Link>
        ),
        true,
      ),
      column(
        "sku",
        t("columns.sku"),
        (record) => (record.sku ? <bdi>{record.sku}</bdi> : EMPTY_VALUE),
        true,
      ),
      column(
        "current_quantity",
        t("columns.quantity"),
        (record) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <span>
              {t("quantityWithUnit", {
                quantity: formatDecimal(locale, record.current_quantity),
                unit: record.unit,
              })}
            </span>
            <LowStockBadge item={record} />
          </div>
        ),
        true,
      ),
      column("reorder_level", t("columns.reorderLevel"), (record) =>
        formatDecimal(locale, record.reorder_level ?? "0"),
      ),
      column("unit_cost", t("columns.averageCost"), (record) =>
        record.unit_cost === null ? EMPTY_VALUE : formatMoney(locale, record.unit_cost),
      ),
      column("category", t("columns.category"), (record) => (
        <CategoryName id={record.asset_category_id} />
      )),
      column("campus", t("columns.campus"), (record) => <CampusName id={record.campus_id} />),
      column(
        "storage_location",
        t("columns.storageLocation"),
        (record) => record.storage_location || EMPTY_VALUE,
      ),
      column(
        "status",
        t("columns.status"),
        (record) => <StockItemStatusBadge item={record} />,
        true,
      ),
      {
        id: STOCK_ITEMS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <RowIconButton
            label={t("actions.editRow", { name: row.original.name })}
            icon={Pencil}
            onClick={() => {
              onEdit(row.original);
            }}
          />
        ),
        meta: { skeleton: <Skeleton className="h-7 w-8" /> },
      },
    ];
  }, [t, locale, onEdit]);
}
