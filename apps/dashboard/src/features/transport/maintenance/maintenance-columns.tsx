"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { MAINTENANCE_TYPE_KEYS } from "@/features/transport/shared/transport-labels";
import { MaintenanceStatusBadge } from "@/features/transport/shared/transport-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { MaintenanceRecord } from "@/services";
import { isCostUnsent } from "@/services/modules/transport/maintenance/maintenance-helper";
import { TRANSPORT_ACTIONS_COLUMN_ID } from "@/services/shared/transport";
import { MaintenanceRowActions, type MaintenanceAction } from "./maintenance-row-actions";

/** The jobs' columns; sortable ids are the keys of `MAINTENANCE_SORT_FIELD`. Memoized on its
 * input, so callers pass a stable handler. */
export function useMaintenanceColumns(
  onAction: (action: MaintenanceAction, job: MaintenanceRecord) => void,
): ColumnDef<MaintenanceRecord>[] {
  const t = useTranslations("transport");
  const locale = useLocale();

  return useMemo<ColumnDef<MaintenanceRecord>[]>(() => {
    const dateColumn = (
      id: string,
      field: "scheduled_on" | "performed_on" | "next_due_on",
      title: string,
    ): ColumnDef<MaintenanceRecord> => ({
      id,
      accessorKey: field,
      header: ({ column }) => <DataGridColumnHeader column={column} title={title} />,
      cell: ({ row }) => {
        const day = row.original[field];
        return day ? formatDate(day, locale) : EMPTY_VALUE;
      },
      meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
    });

    return [
      {
        id: "vehicle",
        enableSorting: false,
        header: () => t("fields.vehicle"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium text-foreground">
              {row.original.vehicle_registration_no}
            </span>
            <span className="text-xs text-muted-foreground">
              {enumLabel(t, MAINTENANCE_TYPE_KEYS, row.original.maintenance_type)}
            </span>
          </div>
        ),
        meta: { headerTitle: t("fields.vehicle"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "work",
        enableSorting: false,
        header: () => t("maintenance.work"),
        cell: ({ row }) => {
          const { description, supplier_name: workshop } = row.original;
          if (!description && !workshop) return EMPTY_VALUE;
          return (
            <div className="flex max-w-xs flex-col">
              {description && <span className="line-clamp-2">{description}</span>}
              {workshop && <span className="text-xs text-muted-foreground">{workshop}</span>}
            </div>
          );
        },
        meta: { headerTitle: t("maintenance.work"), skeleton: <Skeleton className="h-4 w-40" /> },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.status")} />,
        cell: ({ row }) => <MaintenanceStatusBadge status={row.original.status} />,
        meta: {
          headerTitle: t("fields.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      dateColumn("scheduled", "scheduled_on", t("maintenance.scheduledOn")),
      dateColumn("performed", "performed_on", t("maintenance.performedOn")),
      dateColumn("due", "next_due_on", t("maintenance.nextDue")),
      {
        id: "odometer",
        enableSorting: false,
        header: () => t("maintenance.odometer"),
        cell: ({ row }) =>
          row.original.odometer_km === null
            ? EMPTY_VALUE
            : t("maintenance.km", { km: row.original.odometer_km }),
        meta: {
          headerTitle: t("maintenance.odometer"),
          skeleton: <Skeleton className="h-4 w-16" />,
        },
      },
      {
        id: "cost",
        accessorKey: "cost",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("maintenance.cost")} />
        ),
        cell: ({ row }) => {
          const { cost } = row.original;
          if (cost === null) return EMPTY_VALUE;
          return (
            <span className="inline-flex flex-wrap items-center gap-2 tabular-nums">
              {formatMoney(locale, cost)}
              {isCostUnsent(row.original) && (
                <Badge variant="warning" appearance="light">
                  {t("maintenance.notSent")}
                </Badge>
              )}
            </span>
          );
        },
        meta: { headerTitle: t("maintenance.cost"), skeleton: <Skeleton className="h-4 w-16" /> },
      },
      {
        id: TRANSPORT_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => <MaintenanceRowActions job={row.original} onAction={onAction} />,
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ];
  }, [t, locale, onAction]);
}
