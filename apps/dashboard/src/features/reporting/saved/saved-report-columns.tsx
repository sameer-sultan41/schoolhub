"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { SchoolDate } from "@/components/school-date";
import { reportConfigPath } from "@/features/reporting/run/report-url";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import type { SavedReportRecord } from "@/services";
import { SAVED_REPORTS_ACTIONS_COLUMN_ID } from "@/services/modules/reporting/saved-reports/saved-reports-constant";
import { SavedReportRowActions, type SavedReportAction } from "./saved-report-row-actions";

/** The saved reports' columns; sortable ids are the keys of `SAVED_REPORTS_SORT_FIELD`. Pass a
 * stable `onAction`. */
export function useSavedReportColumns(
  onAction: (action: SavedReportAction, record: SavedReportRecord) => void,
): ColumnDef<SavedReportRecord>[] {
  const t = useTranslations("reporting.saved");
  const labels = useReportLabels();

  return useMemo<ColumnDef<SavedReportRecord>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        enableHiding: false,
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("columns.name")} />,
        cell: ({ row: { original } }) => (
          <Link
            href={reportConfigPath(original.report_key, original.config)}
            dir="auto"
            className="block max-w-xs font-medium wrap-anywhere text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {original.name}
          </Link>
        ),
        meta: {
          headerTitle: t("columns.name"),
          skeleton: <Skeleton className="h-4 w-40" />,
        },
      },
      {
        id: "report",
        enableSorting: false,
        header: () => t("columns.report"),
        cell: ({ row }) => labels.titleOf(row.original.report_key),
        meta: {
          headerTitle: t("columns.report"),
          skeleton: <Skeleton className="h-4 w-36" />,
        },
      },
      {
        id: "sharing",
        enableSorting: false,
        header: () => t("columns.sharing"),
        cell: ({ row: { original } }) =>
          original.visibility === "role"
            ? t("sharedWithRole", { role: original.shared_role_name ?? t("roleGone") })
            : t(`visibility.${original.visibility}`),
        meta: {
          headerTitle: t("columns.sharing"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "owner",
        enableSorting: false,
        header: () => t("columns.owner"),
        cell: ({ row: { original } }) =>
          original.is_own ? t("you") : <bdi>{original.owner_name ?? t("ownerGone")}</bdi>,
        meta: {
          headerTitle: t("columns.owner"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "created",
        accessorKey: "created_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.created")} />
        ),
        cell: ({ row }) => <SchoolDate instant={row.original.created_at} />,
        meta: {
          headerTitle: t("columns.created"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: SAVED_REPORTS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => <SavedReportRowActions record={row.original} onAction={onAction} />,
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, labels, onAction],
  );
}
