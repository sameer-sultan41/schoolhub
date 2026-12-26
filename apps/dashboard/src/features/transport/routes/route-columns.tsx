"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { transportRoutePath } from "@/config/paths";
import { ROUTE_SHIFT_KEYS } from "@/features/transport/shared/transport-labels";
import { ActiveStatusBadge } from "@/features/transport/shared/transport-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import type { RouteRecord } from "@/services";
import { TRANSPORT_STATUS_ACTIVE } from "@/services/modules/transport/drivers/drivers-constant";
import { DEFAULT_ROUTE_SHIFT } from "@/services/modules/transport/routes/routes-constant";
import { TRANSPORT_ACTIONS_COLUMN_ID } from "@/services/shared/transport";
import { CoverStatus } from "./cover-status";

export interface RouteColumnsOptions {
  canEdit: boolean;
  canDelete: boolean;
  campusName: (campusId: string | null | undefined) => string;
  onEdit: (record: RouteRecord) => void;
  onDelete: (record: RouteRecord) => void;
}

/** The routes' columns; sortable ids are the keys of `ROUTES_SORT_FIELD`. */
export function useRouteColumns({
  canEdit,
  canDelete,
  campusName,
  onEdit,
  onDelete,
}: RouteColumnsOptions): ColumnDef<RouteRecord>[] {
  const t = useTranslations("transport");

  return useMemo<ColumnDef<RouteRecord>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.routeName")} />
        ),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <Link
              href={transportRoutePath(row.original.id)}
              className="font-medium text-primary hover:underline"
            >
              {row.original.name}
            </Link>
            {row.original.code && (
              <span className="text-xs text-muted-foreground">{row.original.code}</span>
            )}
          </div>
        ),
        meta: { headerTitle: t("fields.routeName"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "shift",
        accessorKey: "shift",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.shift")} />,
        cell: ({ row }) =>
          enumLabel(t, ROUTE_SHIFT_KEYS, row.original.shift ?? DEFAULT_ROUTE_SHIFT),
        meta: { headerTitle: t("fields.shift"), skeleton: <Skeleton className="h-4 w-20" /> },
      },
      {
        id: "campus",
        enableSorting: false,
        header: () => t("fields.campus"),
        cell: ({ row }) => campusName(row.original.campus_id),
        meta: { headerTitle: t("fields.campus"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "vehicle",
        enableSorting: false,
        header: () => t("fields.vehicle"),
        cell: ({ row }) => {
          const { vehicle_registration_no: registration, vehicle_capacity: capacity } =
            row.original;
          if (registration === null) return EMPTY_VALUE;
          return (
            <div className="flex flex-col">
              <span>{registration}</span>
              {capacity !== null && (
                <span className="text-xs text-muted-foreground">
                  {t("routes.seats", { count: capacity })}
                </span>
              )}
            </div>
          );
        },
        meta: { headerTitle: t("fields.vehicle"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "driver",
        enableSorting: false,
        header: () => t("fields.driver"),
        cell: ({ row }) => row.original.driver_name ?? EMPTY_VALUE,
        meta: { headerTitle: t("fields.driver"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "cover",
        enableSorting: false,
        header: () => t("fields.cover"),
        cell: ({ row }) => <CoverStatus route={row.original} />,
        meta: {
          headerTitle: t("fields.cover"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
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
        cell: ({ row }) => {
          const { name } = row.original;
          return (
            <RowEditRemoveActions
              editLabel={canEdit ? t("actions.editRow", { name }) : undefined}
              onEdit={() => {
                onEdit(row.original);
              }}
              removeLabel={canDelete ? t("actions.deleteRow", { name }) : undefined}
              onRemove={() => {
                onDelete(row.original);
              }}
            />
          );
        },
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, canEdit, canDelete, campusName, onEdit, onDelete],
  );
}
