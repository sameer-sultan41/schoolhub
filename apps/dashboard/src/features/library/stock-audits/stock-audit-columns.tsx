"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { libraryStockAuditPath } from "@/config/paths";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDateTime } from "@/lib/helpers";
import type { StockAuditRecord } from "@/services";
import { StockAuditStatusBadge } from "./stock-audit-status-badge";

/** The audits' columns; sortable ids are the keys of `STOCK_AUDITS_SORT_FIELD`. */
export function useStockAuditColumns(): ColumnDef<StockAuditRecord>[] {
  const t = useTranslations("library.stockAudits");
  const locale = useLocale();

  return useMemo<ColumnDef<StockAuditRecord>[]>(
    () => [
      {
        id: "campus",
        enableSorting: false,
        enableHiding: false,
        header: () => t("columns.campus"),
        cell: ({ row }) => (
          <Button
            mode="link"
            className="max-w-xs text-start font-medium break-words whitespace-normal"
            asChild
          >
            <Link href={libraryStockAuditPath(row.original.id)}>
              <bdi>{row.original.campus_name ?? t("wholeSchool")}</bdi>
            </Link>
          </Button>
        ),
        meta: {
          headerTitle: t("columns.campus"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "category",
        enableSorting: false,
        header: () => t("columns.category"),
        cell: ({ row }) => <bdi>{row.original.book_category_name ?? t("everyCategory")}</bdi>,
        meta: {
          headerTitle: t("columns.category"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.status")} />
        ),
        cell: ({ row }) => <StockAuditStatusBadge status={row.original.status} />,
        meta: {
          headerTitle: t("columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      {
        id: "started_at",
        accessorKey: "started_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.startedAt")} />
        ),
        cell: ({ row }) => formatDateTime(row.original.started_at, locale),
        meta: {
          headerTitle: t("columns.startedAt"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "closed_at",
        accessorKey: "closed_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.closedAt")} />
        ),
        cell: ({ row }) =>
          row.original.closed_at ? formatDateTime(row.original.closed_at, locale) : EMPTY_VALUE,
        meta: {
          headerTitle: t("columns.closedAt"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "missing",
        enableSorting: false,
        header: () => t("columns.missing"),
        cell: ({ row }) => row.original.summary?.missing.toLocaleString(locale) ?? EMPTY_VALUE,
        meta: {
          headerTitle: t("columns.missing"),
          skeleton: <Skeleton className="h-4 w-10" />,
        },
      },
    ],
    [t, locale],
  );
}
