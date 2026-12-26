"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { PurchaseOrderListRecord } from "@/services";
import { OrderStatusBadge } from "./order-status-badge";

/** The orders table's columns; the sortable ids are `PURCHASE_ORDERS_SORT_FIELD`'s keys. */
export function usePurchaseOrderColumns(): ColumnDef<PurchaseOrderListRecord>[] {
  const t = useTranslations("inventory.purchaseOrders.columns");
  const locale = useLocale();

  return useMemo<ColumnDef<PurchaseOrderListRecord>[]>(
    () => [
      {
        id: "po_no",
        accessorKey: "po_no",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("number")} />,
        cell: ({ row }) => (
          <Link
            href={Paths.INVENTORY_PURCHASE_ORDER(row.original.id)}
            className="font-medium text-primary hover:underline"
          >
            <bdi>{row.original.po_no}</bdi>
          </Link>
        ),
        meta: { headerTitle: t("number"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "supplier",
        enableSorting: false,
        header: () => t("supplier"),
        cell: ({ row }) => row.original.supplier_name,
        meta: { headerTitle: t("supplier"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: "campus",
        enableSorting: false,
        header: () => t("campus"),
        cell: ({ row }) => row.original.campus_name,
        meta: { headerTitle: t("campus"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("status"),
        cell: ({ row }) => <OrderStatusBadge status={row.original.status} />,
        meta: {
          headerTitle: t("status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: "expected_date",
        accessorKey: "expected_date",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("expectedDate")} />,
        cell: ({ row }) =>
          row.original.expected_date ? formatDate(row.original.expected_date, locale) : EMPTY_VALUE,
        meta: { headerTitle: t("expectedDate"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "line_count",
        enableSorting: false,
        header: () => t("lines"),
        cell: ({ row }) => row.original.line_count.toLocaleString(locale),
        meta: { headerTitle: t("lines"), skeleton: <Skeleton className="h-4 w-8" /> },
      },
      {
        id: "total_amount",
        accessorKey: "total_amount",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("total")} />,
        cell: ({ row }) => (
          <span className="tabular-nums">{formatMoney(locale, row.original.total_amount)}</span>
        ),
        meta: { headerTitle: t("total"), skeleton: <Skeleton className="h-4 w-20" /> },
      },
      {
        id: "created_at",
        accessorKey: "created_at",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("created")} />,
        cell: ({ row }) => formatDate(row.original.created_at, locale),
        meta: { headerTitle: t("created"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
    ],
    [t, locale],
  );
}
