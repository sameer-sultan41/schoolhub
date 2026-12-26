"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import type { ColumnDef } from "@tanstack/react-table";
import { useLocale, useTranslations } from "next-intl";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { MAINTENANCE_TYPE_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { AssetMaintenanceRecord } from "@/services";
import { MAINTENANCE_SORTABLE_IDS } from "@/services/modules/inventory/asset-maintenance/asset-maintenance-constant";
import { ExpenseStatusBadge } from "./expense-status-badge";
import { MaintenanceStatusBadge } from "./maintenance-status-badge";

/** The list's columns. Each row links to its record, where the actions are. */
export function useMaintenanceColumns() {
  const t = useTranslations("inventory");
  const locale = useLocale();

  return useMemo<ColumnDef<AssetMaintenanceRecord>[]>(() => {
    const column = (
      id: string,
      title: string,
      value: (record: AssetMaintenanceRecord) => ReactNode,
    ): ColumnDef<AssetMaintenanceRecord> => {
      const isSortable = MAINTENANCE_SORTABLE_IDS.includes(id);
      return {
        id,
        ...(isSortable ? { accessorKey: id } : { enableSorting: false }),
        header: ({ column: header }) =>
          isSortable ? <DataGridColumnHeader column={header} title={title} /> : title,
        cell: ({ row }) => value(row.original),
        meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
      };
    };
    const date = (value: string | null | undefined) =>
      value ? formatDate(value, locale) : EMPTY_VALUE;

    return [
      column("asset", t("maintenance.columns.asset"), (record) => (
        <div className="space-y-1">
          <Link
            href={Paths.INVENTORY_MAINTENANCE_RECORD(record.id)}
            className="font-medium text-primary hover:underline"
          >
            <bdi>{record.asset_tag}</bdi>
          </Link>
          <p>{record.asset_name}</p>
        </div>
      )),
      column("type", t("maintenance.columns.type"), (record) =>
        enumLabel(t, MAINTENANCE_TYPE_LABEL_KEY, record.maintenance_type),
      ),
      column("status", t("maintenance.columns.status"), (record) => (
        <MaintenanceStatusBadge status={record.status} />
      )),
      column("details", t("maintenance.columns.details"), (record) => (
        <p className="line-clamp-2 min-w-48 whitespace-normal">
          {record.fault_description || record.description || EMPTY_VALUE}
        </p>
      )),
      column("scheduled_on", t("maintenance.columns.scheduledOn"), (record) =>
        date(record.scheduled_on),
      ),
      column("performed_on", t("maintenance.columns.performedOn"), (record) =>
        date(record.performed_on),
      ),
      column("next_due_on", t("maintenance.columns.nextDueOn"), (record) =>
        date(record.next_due_on),
      ),
      column(
        "supplier",
        t("maintenance.columns.supplier"),
        (record) => record.supplier_name || EMPTY_VALUE,
      ),
      column("cost", t("maintenance.columns.cost"), (record) => (
        <span className="tabular-nums">
          {record.cost ? formatMoney(locale, record.cost) : EMPTY_VALUE}
        </span>
      )),
      column("expense", t("maintenance.columns.expense"), (record) =>
        record.expense_status ? <ExpenseStatusBadge status={record.expense_status} /> : EMPTY_VALUE,
      ),
      column("created_at", t("maintenance.columns.createdAt"), (record) => date(record.created_at)),
    ];
  }, [t, locale]);
}
