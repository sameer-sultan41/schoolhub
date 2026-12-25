"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { ExpiryDate } from "@/features/transport/shared/expiry-date";
import { TRANSPORT_ROLE_KEYS } from "@/features/transport/shared/transport-labels";
import { ActiveStatusBadge } from "@/features/transport/shared/transport-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import type { DriverRecord } from "@/services";
import {
  TRANSPORT_ROLE_DRIVER,
  TRANSPORT_STATUS_ACTIVE,
} from "@/services/modules/transport/drivers/drivers-constant";
import { TRANSPORT_ACTIONS_COLUMN_ID } from "@/services/shared/transport";

export interface DriverColumnsOptions {
  canEdit: boolean;
  campusName: (campusId: string | null | undefined) => string;
  onEdit: (record: DriverRecord) => void;
}

/** The transport staff's columns; sortable ids are the keys of `DRIVERS_SORT_FIELD`. */
export function useDriverColumns({
  canEdit,
  campusName,
  onEdit,
}: DriverColumnsOptions): ColumnDef<DriverRecord>[] {
  const t = useTranslations("transport");

  return useMemo<ColumnDef<DriverRecord>[]>(
    () => [
      {
        id: "name",
        enableSorting: false,
        header: () => t("fields.staffName"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium text-foreground">{row.original.staff_name}</span>
            <span className="text-xs text-muted-foreground">{row.original.employee_number}</span>
          </div>
        ),
        meta: { headerTitle: t("fields.staffName"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "role",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.role")} />,
        accessorFn: (record) => record.transport_role ?? TRANSPORT_ROLE_DRIVER,
        cell: ({ row }) =>
          enumLabel(t, TRANSPORT_ROLE_KEYS, row.original.transport_role ?? TRANSPORT_ROLE_DRIVER),
        meta: { headerTitle: t("fields.role"), skeleton: <Skeleton className="h-4 w-20" /> },
      },
      {
        id: "campus",
        enableSorting: false,
        header: () => t("fields.campus"),
        cell: ({ row }) => campusName(row.original.campus_id),
        meta: { headerTitle: t("fields.campus"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "licence",
        enableSorting: false,
        header: () => t("fields.licenceNo"),
        cell: ({ row }) =>
          [row.original.license_no, row.original.license_type].filter(Boolean).join(" · ") ||
          EMPTY_VALUE,
        meta: { headerTitle: t("fields.licenceNo"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "licenceExpiry",
        accessorKey: "license_expiry",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.licenceExpiry")} />
        ),
        cell: ({ row }) => (
          <ExpiryDate
            value={row.original.license_expiry}
            isWatched={row.original.status === TRANSPORT_STATUS_ACTIVE}
          />
        ),
        meta: {
          headerTitle: t("fields.licenceExpiry"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.status")} />,
        cell: ({ row }) => (
          <ActiveStatusBadge status={row.original.status ?? TRANSPORT_STATUS_ACTIVE} />
        ),
        meta: {
          headerTitle: t("fields.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: TRANSPORT_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <RowEditRemoveActions
            editLabel={
              canEdit ? t("actions.editRow", { name: row.original.staff_name }) : undefined
            }
            onEdit={() => {
              onEdit(row.original);
            }}
          />
        ),
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, canEdit, campusName, onEdit],
  );
}
