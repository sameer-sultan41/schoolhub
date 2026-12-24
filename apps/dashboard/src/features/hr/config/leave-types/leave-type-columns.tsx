"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import type { LeaveTypeRecord } from "@/services";
import {
  DEFAULT_LEAVE_APPLIES_TO,
  LEAVE_TYPES_ACTIONS_COLUMN_ID,
} from "@/services/modules/leave-types/leave-types-constant";
import { ActiveBadge } from "@/features/hr/config/shared/active-badge";

/** The leave types table's columns; sortable ids are the keys of `LEAVE_TYPES_SORT_FIELD`. */
export function useLeaveTypeColumns(
  canEdit: boolean,
  canRemove: boolean,
  onEdit: (record: LeaveTypeRecord) => void,
  onRemove: (record: LeaveTypeRecord) => void,
): ColumnDef<LeaveTypeRecord>[] {
  const t = useTranslations("hr");

  return useMemo<ColumnDef<LeaveTypeRecord>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("leaveTypes.fields.name")} />
        ),
        meta: {
          headerTitle: t("leaveTypes.fields.name"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "code",
        accessorKey: "code",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("leaveTypes.fields.code")} />
        ),
        meta: {
          headerTitle: t("leaveTypes.fields.code"),
          skeleton: <Skeleton className="h-4 w-12" />,
        },
      },
      {
        id: "appliesTo",
        enableSorting: false,
        header: () => t("leaveTypes.fields.appliesTo"),
        cell: ({ row }) =>
          t(`leaveTypes.appliesTo.${row.original.applies_to ?? DEFAULT_LEAVE_APPLIES_TO}`),
        meta: {
          headerTitle: t("leaveTypes.fields.appliesTo"),
          skeleton: <Skeleton className="h-4 w-16" />,
        },
      },
      {
        id: "paid",
        enableSorting: false,
        header: () => t("leaveTypes.fields.isPaid"),
        cell: ({ row }) => t(row.original.is_paid === false ? "config.no" : "config.yes"),
        meta: {
          headerTitle: t("leaveTypes.fields.isPaid"),
          skeleton: <Skeleton className="h-4 w-8" />,
        },
      },
      {
        id: "longestRun",
        enableSorting: false,
        header: () => t("leaveTypes.fields.maxConsecutiveDays"),
        cell: ({ row }) => row.original.max_consecutive_days ?? t("leaveTypes.noLimit"),
        meta: {
          headerTitle: t("leaveTypes.fields.maxConsecutiveDays"),
          skeleton: <Skeleton className="h-4 w-10" />,
        },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("config.status"),
        cell: ({ row }) => <ActiveBadge isActive={row.original.is_active} />,
        meta: {
          headerTitle: t("config.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: LEAVE_TYPES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          return (
            <RowEditRemoveActions
              editLabel={canEdit ? t("config.editRow", { name: record.name }) : undefined}
              onEdit={() => {
                onEdit(record);
              }}
              removeLabel={canRemove ? t("config.removeRow", { name: record.name }) : undefined}
              onRemove={() => {
                onRemove(record);
              }}
            />
          );
        },
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, canEdit, canRemove, onEdit, onRemove],
  );
}
