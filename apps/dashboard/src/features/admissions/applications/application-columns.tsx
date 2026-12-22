"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import { APPLICATION_STATUS_STYLE } from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDateTime } from "@/lib/helpers";
import type { ApplicationRecord } from "@/services";
import { APPLICATION_COLUMN_IDS } from "@/services/modules/admissions/applications/applications-constant";

/** The applications table's columns; the sortable ids are `APPLICATIONS_SORT_FIELD`'s keys. The
 * applicant's name links to the application's page, where every action lives. */
export function useApplicationColumns(): ColumnDef<ApplicationRecord>[] {
  const t = useTranslations("admissions.applications");
  const locale = useLocale();

  return useMemo<ColumnDef<ApplicationRecord>[]>(
    () => [
      {
        id: APPLICATION_COLUMN_IDS.number,
        accessorKey: "application_no",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.number")} />
        ),
        cell: ({ row }) => <span className="tabular-nums">{row.original.application_no}</span>,
        meta: { headerTitle: t("columns.number"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: APPLICATION_COLUMN_IDS.applicant,
        accessorKey: "applicant_name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.applicant")} />
        ),
        cell: ({ row }) => (
          <Link
            href={Paths.ADMISSIONS_APPLICATION(row.original.id)}
            className="font-medium text-foreground hover:underline"
          >
            {row.original.applicant_name}
          </Link>
        ),
        meta: { headerTitle: t("columns.applicant"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: APPLICATION_COLUMN_IDS.guardian,
        enableSorting: false,
        header: () => t("columns.guardian"),
        cell: ({ row }) => row.original.guardian_name,
        meta: { headerTitle: t("columns.guardian"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: APPLICATION_COLUMN_IDS.status,
        accessorKey: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.status")} />
        ),
        cell: ({ row }) => (
          <AdmissionsStatusBadge status={row.original.status} style={APPLICATION_STATUS_STYLE} />
        ),
        meta: {
          headerTitle: t("columns.status"),
          skeleton: <Skeleton className="h-5 w-24 rounded-full" />,
        },
      },
      {
        id: APPLICATION_COLUMN_IDS.submittedAt,
        accessorKey: "submitted_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.submittedAt")} />
        ),
        cell: ({ row }) =>
          row.original.submitted_at
            ? formatDateTime(row.original.submitted_at, locale)
            : EMPTY_VALUE,
        meta: {
          headerTitle: t("columns.submittedAt"),
          skeleton: <Skeleton className="h-4 w-36" />,
        },
      },
    ],
    [t, locale],
  );
}
