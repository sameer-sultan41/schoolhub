"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { formatDate } from "@/lib/helpers";
import type { LeaveBalanceRecord } from "@/services";
import { LEAVE_BALANCES_ACTIONS_COLUMN_ID } from "@/services/modules/leave-balances/leave-balances-constant";

export interface BalanceColumnHandlers {
  /** Whether the row is the viewer's own: HR never adjusts their own leave. */
  isOwn: (record: LeaveBalanceRecord) => boolean;
  onAdjust: (record: LeaveBalanceRecord) => void;
  onHistory: (record: LeaveBalanceRecord) => void;
}

type DayField =
  "entitled_days" | "carried_forward_days" | "adjustment_days" | "used_days" | "pending_days";

const DAY_COLUMNS: readonly { id: string; field: DayField; labelKey: string }[] = [
  { id: "entitled", field: "entitled_days", labelKey: "entitled" },
  { id: "carried", field: "carried_forward_days", labelKey: "carried" },
  { id: "adjusted", field: "adjustment_days", labelKey: "adjusted" },
  { id: "used", field: "used_days", labelKey: "used" },
  { id: "pending", field: "pending_days", labelKey: "pending" },
];

/** The balances table's columns; sortable ids are the keys of `LEAVE_BALANCES_SORT_FIELD`. */
export function useBalanceColumns({
  isOwn,
  onAdjust,
  onHistory,
}: BalanceColumnHandlers): ColumnDef<LeaveBalanceRecord>[] {
  const t = useTranslations("hr.balances");
  const locale = useLocale();

  return useMemo<ColumnDef<LeaveBalanceRecord>[]>(
    () => [
      {
        id: "staff",
        accessorKey: "staff_name",
        enableSorting: false,
        header: () => t("columns.staff"),
        meta: { headerTitle: t("columns.staff"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "leaveType",
        accessorKey: "leave_type_name",
        enableSorting: false,
        header: () => t("columns.leaveType"),
        meta: { headerTitle: t("columns.leaveType"), skeleton: <Skeleton className="h-4 w-20" /> },
      },
      {
        id: "period",
        accessorKey: "period_start",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.period")} />
        ),
        cell: ({ row }) =>
          t("period", {
            from: formatDate(row.original.period_start, locale),
            to: formatDate(row.original.period_end, locale),
          }),
        meta: { headerTitle: t("columns.period"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      ...DAY_COLUMNS.map<ColumnDef<LeaveBalanceRecord>>(({ id, field, labelKey }) => ({
        id,
        enableSorting: false,
        header: () => t(`columns.${labelKey}`),
        cell: ({ row }) => row.original[field] ?? "0",
        meta: { headerTitle: t(`columns.${labelKey}`), skeleton: <Skeleton className="h-4 w-8" /> },
      })),
      {
        id: "available",
        enableSorting: false,
        header: () => t("columns.available"),
        cell: ({ row }) => <span className="font-medium">{row.original.available_days}</span>,
        meta: { headerTitle: t("columns.available"), skeleton: <Skeleton className="h-4 w-8" /> },
      },
      {
        id: LEAVE_BALANCES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          const own = isOwn(record);
          return (
            <div className="flex justify-end gap-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                disabled={own}
                title={own ? t("adjust.ownDisabled") : undefined}
                aria-label={t("adjust.rowLabel", { name: record.staff_name })}
                onClick={() => {
                  onAdjust(record);
                }}
              >
                {t("adjust.action")}
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                aria-label={t("history.rowLabel", { name: record.staff_name })}
                onClick={() => {
                  onHistory(record);
                }}
              >
                {t("history.action")}
              </Button>
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-28" /> },
      },
    ],
    [t, locale, isOwn, onAdjust, onHistory],
  );
}
