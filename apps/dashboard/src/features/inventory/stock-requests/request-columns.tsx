"use client";

import { useMemo, type ReactNode } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate, formatDateTime } from "@/lib/helpers";
import type { StockRequestRecord } from "@/services";
import { STOCK_REQUESTS_ACTIONS_COLUMN_ID } from "@/services/modules/inventory/stock-requests/stock-requests-constant";
import { StockRequestStatusBadge } from "./stock-request-status-badge";

export interface RequestColumnOptions {
  /** Off for "My requests": every row is the viewer's. */
  showRequester: boolean;
  /** `useCallback`-stable, as the columns are memoized on it. */
  renderActions: (request: StockRequestRecord) => ReactNode;
}

/** The two request lists' columns; the sortable ids are `STOCK_REQUESTS_SORT_FIELD`'s keys. */
export function useRequestColumns({
  showRequester,
  renderActions,
}: RequestColumnOptions): ColumnDef<StockRequestRecord>[] {
  const t = useTranslations("inventory.stockRequests");
  const locale = useLocale();

  return useMemo<ColumnDef<StockRequestRecord>[]>(() => {
    const text = (
      id: string,
      title: string,
      value: (request: StockRequestRecord) => ReactNode,
    ): ColumnDef<StockRequestRecord> => ({
      id,
      enableSorting: false,
      header: () => title,
      cell: ({ row }) => value(row.original),
      meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
    });
    const sortable = (
      id: "created_at" | "needed_by",
      title: string,
      value: (request: StockRequestRecord) => string,
    ): ColumnDef<StockRequestRecord> => ({
      id,
      accessorKey: id,
      header: ({ column }) => <DataGridColumnHeader column={column} title={title} />,
      cell: ({ row }) => value(row.original),
      meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
    });

    return [
      ...(showRequester
        ? [text("requester", t("columns.requester"), (row) => row.requested_by_staff_name)]
        : []),
      text("items", t("columns.items"), (row) => (
        <span className="block max-w-64 truncate">
          {row.items.map((line) => line.item_name).join(", ")}
        </span>
      )),
      text("campus", t("columns.campus"), (row) => row.campus_name),
      sortable("needed_by", t("columns.neededBy"), (row) =>
        row.needed_by ? formatDate(row.needed_by, locale) : EMPTY_VALUE,
      ),
      sortable("created_at", t("columns.requestedAt"), (row) =>
        formatDateTime(row.created_at, locale),
      ),
      text("status", t("columns.status"), (row) => <StockRequestStatusBadge status={row.status} />),
      {
        id: STOCK_REQUESTS_ACTIONS_COLUMN_ID,
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">{t("columns.actions")}</span>,
        cell: ({ row }) => (
          <div className="flex items-center gap-1">{renderActions(row.original)}</div>
        ),
        meta: { headerTitle: t("columns.actions"), skeleton: <Skeleton className="h-8 w-16" /> },
      },
    ];
  }, [t, locale, showRequester, renderActions]);
}
