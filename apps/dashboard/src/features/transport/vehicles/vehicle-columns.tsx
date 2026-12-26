"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { ExpiryDate } from "@/features/transport/shared/expiry-date";
import { VEHICLE_TYPE_KEYS } from "@/features/transport/shared/transport-labels";
import { VehicleStatusBadge } from "@/features/transport/shared/transport-status-badge";
import { enumLabel } from "@/lib/enum-label";
import type { VehicleRecord } from "@/services";
import { VEHICLE_STATUS_RETIRED } from "@/services/modules/transport/vehicles/vehicles-constant";
import { TRANSPORT_ACTIONS_COLUMN_ID } from "@/services/shared/transport";
import { VehicleDocuments } from "./vehicle-documents";

export interface VehicleColumnsOptions {
  canEdit: boolean;
  canRetire: boolean;
  campusName: (campusId: string | null | undefined) => string;
  onEdit: (record: VehicleRecord) => void;
  onRetire: (record: VehicleRecord) => void;
}

/** The fleet's columns; sortable ids are the keys of `VEHICLES_SORT_FIELD`. Memoized on its
 * inputs, so callers pass stable handlers. A retired vehicle can no longer be changed. */
export function useVehicleColumns({
  canEdit,
  canRetire,
  campusName,
  onEdit,
  onRetire,
}: VehicleColumnsOptions): ColumnDef<VehicleRecord>[] {
  const t = useTranslations("transport");

  return useMemo<ColumnDef<VehicleRecord>[]>(() => {
    const isInUse = (record: VehicleRecord) => record.status !== VEHICLE_STATUS_RETIRED;
    return [
      {
        id: "registration",
        accessorKey: "registration_no",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.registration")} />
        ),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium text-foreground">{row.original.registration_no}</span>
            {row.original.make_model && (
              <span className="text-xs text-muted-foreground">{row.original.make_model}</span>
            )}
          </div>
        ),
        meta: {
          headerTitle: t("fields.registration"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "type",
        enableSorting: false,
        header: () => t("fields.vehicleType"),
        cell: ({ row }) => enumLabel(t, VEHICLE_TYPE_KEYS, row.original.vehicle_type),
        meta: {
          headerTitle: t("fields.vehicleType"),
          skeleton: <Skeleton className="h-4 w-16" />,
        },
      },
      {
        id: "capacity",
        accessorKey: "capacity",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.capacity")} />
        ),
        meta: { headerTitle: t("fields.capacity"), skeleton: <Skeleton className="h-4 w-8" /> },
      },
      {
        id: "campus",
        enableSorting: false,
        header: () => t("fields.campus"),
        cell: ({ row }) => campusName(row.original.campus_id),
        meta: { headerTitle: t("fields.campus"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "insurance",
        accessorKey: "insurance_expiry",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.insuranceExpiry")} />
        ),
        cell: ({ row }) => (
          <ExpiryDate value={row.original.insurance_expiry} isWatched={isInUse(row.original)} />
        ),
        meta: {
          headerTitle: t("fields.insuranceExpiry"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "fitness",
        accessorKey: "fitness_expiry",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fields.fitnessExpiry")} />
        ),
        cell: ({ row }) => (
          <ExpiryDate value={row.original.fitness_expiry} isWatched={isInUse(row.original)} />
        ),
        meta: {
          headerTitle: t("fields.fitnessExpiry"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "documents",
        enableSorting: false,
        header: () => t("fields.documents"),
        cell: ({ row }) => <VehicleDocuments vehicle={row.original} />,
        meta: { headerTitle: t("fields.documents"), skeleton: <Skeleton className="h-4 w-16" /> },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.status")} />,
        cell: ({ row }) => <VehicleStatusBadge status={row.original.status} />,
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
          const record = row.original;
          if (!isInUse(record)) return null;
          const name = record.registration_no;
          return (
            <RowEditRemoveActions
              editLabel={canEdit ? t("actions.editRow", { name }) : undefined}
              onEdit={() => {
                onEdit(record);
              }}
              removeLabel={canRetire ? t("actions.retireRow", { name }) : undefined}
              onRemove={() => {
                onRetire(record);
              }}
            />
          );
        },
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ];
  }, [t, canEdit, canRetire, campusName, onEdit, onRetire]);
}
