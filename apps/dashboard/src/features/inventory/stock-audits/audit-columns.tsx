"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/helpers";
import type { InventoryStockAuditRecord } from "@/services";
import { StockAuditStatusBadge } from "./stock-audit-status-badge";

/** The stock counts' columns; the sortable ids are `STOCK_AUDITS_SORT_FIELD`'s keys. The campus
 * opens the count: its link names the start date too, since a campus has many counts. */
export function useAuditColumns(): ColumnDef<InventoryStockAuditRecord>[] {
  const t = useTranslations("inventory.stockAudits");
  const locale = useLocale();

  return useMemo<ColumnDef<InventoryStockAuditRecord>[]>(() => {
    const text = (
      id: string,
      title: string,
      value: (audit: InventoryStockAuditRecord) => ReactNode,
    ): ColumnDef<InventoryStockAuditRecord> => ({
      id,
      enableSorting: false,
      header: () => title,
      cell: ({ row }) => value(row.original),
      meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
    });
    const date = (
      id: "started_at" | "closed_at",
      title: string,
    ): ColumnDef<InventoryStockAuditRecord> => ({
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
      text("campus", t("columns.campus"), (audit) => (
        <Link
          href={Paths.INVENTORY_STOCK_AUDIT(audit.id)}
          className="font-medium text-foreground hover:text-primary"
          aria-label={t("actions.open", {
            campus: audit.campus_name,
            date: formatDate(audit.started_at, locale),
          })}
        >
          {audit.campus_name}
        </Link>
      )),
      text(
        "category",
        t("columns.category"),
        (audit) => audit.asset_category_name ?? t("everyCategory"),
      ),
      text("status", t("columns.status"), (audit) => (
        <StockAuditStatusBadge status={audit.status} />
      )),
      text("progress", t("columns.progress"), (audit) =>
        t("progress", { counted: audit.counted_count, total: audit.item_count }),
      ),
      text("differences", t("columns.differences"), (audit) => String(audit.variance_count)),
      date("started_at", t("columns.startedAt")),
      date("closed_at", t("columns.closedAt")),
    ];
  }, [t, locale]);
}
