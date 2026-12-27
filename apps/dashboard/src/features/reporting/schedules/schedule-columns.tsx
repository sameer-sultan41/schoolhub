"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Skeleton } from "@schoolhub/ui";

import { reportSchedulePath } from "@/config/paths";
import type { ReportScheduleRecord } from "@/services";
import { SCHEDULES_ACTIONS_COLUMN_ID } from "@/services/modules/reporting/schedules/schedules-constant";
import type { ScheduleAction } from "./schedule-access";
import { ScheduleRowActions } from "./schedule-row-actions";
import { LastRun, NextRun, ScheduleState } from "./schedule-state";
import { useScheduleLabels } from "./use-schedule-labels";

/** The schedules' columns. The server lists the newest first and sorts by nothing shown here. Pass
 * a stable `onAction`. */
export function useScheduleColumns(
  onAction: (action: ScheduleAction, schedule: ReportScheduleRecord) => void,
): ColumnDef<ReportScheduleRecord>[] {
  const t = useTranslations("reporting.schedules");
  const labels = useScheduleLabels();

  return useMemo<ColumnDef<ReportScheduleRecord>[]>(
    () => [
      {
        id: "name",
        enableSorting: false,
        enableHiding: false,
        header: () => t("columns.name"),
        cell: ({ row: { original } }) => (
          <Link
            href={reportSchedulePath(original.id)}
            dir="auto"
            className="block max-w-xs font-medium wrap-anywhere text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
          >
            {original.saved_report_name}
          </Link>
        ),
        meta: { headerTitle: t("columns.name"), skeleton: <Skeleton className="h-4 w-40" /> },
      },
      {
        id: "timing",
        enableSorting: false,
        header: () => t("columns.timing"),
        cell: ({ row: { original } }) => (
          <div>
            <p>{labels.timing(original)}</p>
            <p className="text-xs text-muted-foreground">{original.timezone}</p>
          </div>
        ),
        meta: { headerTitle: t("columns.timing"), skeleton: <Skeleton className="h-4 w-44" /> },
      },
      {
        id: "state",
        enableSorting: false,
        header: () => t("columns.state"),
        cell: ({ row }) => <ScheduleState schedule={row.original} />,
        meta: {
          headerTitle: t("columns.state"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: "last",
        enableSorting: false,
        header: () => t("columns.last"),
        cell: ({ row }) => <LastRun schedule={row.original} />,
        meta: { headerTitle: t("columns.last"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: "next",
        enableSorting: false,
        header: () => t("columns.next"),
        cell: ({ row }) => <NextRun schedule={row.original} />,
        meta: { headerTitle: t("columns.next"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: "owner",
        enableSorting: false,
        header: () => t("columns.owner"),
        cell: ({ row: { original } }) =>
          original.is_own ? t("you") : <bdi>{original.owner_name ?? t("gone")}</bdi>,
        meta: { headerTitle: t("columns.owner"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: SCHEDULES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => <ScheduleRowActions schedule={row.original} onAction={onAction} />,
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, labels, onAction],
  );
}
