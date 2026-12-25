"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { transportRoutePath } from "@/config/paths";
import { RideStateBadge } from "@/features/transport/shared/transport-status-badge";
import { formatDate } from "@/lib/helpers";
import type { AcademicSessionSummary, AssignmentRecord } from "@/services";
import { LOCKED_SESSION_STATUSES } from "@/services/modules/school-organization/school-organization-constant";
import { rideState } from "@/services/modules/transport/assignments/assignments-helper";
import { toTimeInput } from "@/services/modules/transport/route-stops/route-stops-helper";
import { TRANSPORT_ACTIONS_COLUMN_ID } from "@/services/shared/transport";
import { AssignmentRowActions, type RideAction } from "./assignment-row-actions";

export interface AssignmentColumnsOptions {
  today: string;
  /** Whether the viewer may open a route's page. */
  linksRoutes: boolean;
  /** The ride's session; `undefined` until the sessions are loaded. */
  sessionOf: (ride: AssignmentRecord) => AcademicSessionSummary | undefined;
  onAction: (action: RideAction, ride: AssignmentRecord) => void;
}

/** The riders' columns; sortable ids are the keys of `ASSIGNMENTS_SORT_FIELD`. */
export function useAssignmentColumns({
  today,
  linksRoutes,
  sessionOf,
  onAction,
}: AssignmentColumnsOptions): ColumnDef<AssignmentRecord>[] {
  const t = useTranslations("transport.assignments");
  const tFields = useTranslations("transport.fields");
  const locale = useLocale();

  return useMemo<ColumnDef<AssignmentRecord>[]>(() => {
    const stopAt = (stop: string, time: string | null) =>
      time ? t("stopAt", { stop, time: toTimeInput(time) }) : stop;

    return [
      {
        id: "student",
        enableSorting: false,
        header: () => t("student"),
        cell: ({ row }) => (
          <div className="flex flex-col">
            <span className="font-medium">{row.original.student_name}</span>
            <span className="text-xs text-muted-foreground">{row.original.admission_number}</span>
          </div>
        ),
        meta: { headerTitle: t("student"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "route",
        enableSorting: false,
        header: () => t("route"),
        cell: ({ row: { original: ride } }) =>
          linksRoutes ? (
            <Link href={transportRoutePath(ride.route_id)} className="text-primary hover:underline">
              {ride.route_name}
            </Link>
          ) : (
            ride.route_name
          ),
        meta: { headerTitle: t("route"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "pickup",
        enableSorting: false,
        header: () => t("pickup"),
        cell: ({ row }) => stopAt(row.original.pickup_stop_name, row.original.pickup_time),
        meta: { headerTitle: t("pickup"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "drop",
        enableSorting: false,
        header: () => t("drop"),
        cell: ({ row }) => stopAt(row.original.drop_stop_name, row.original.drop_time),
        meta: { headerTitle: t("drop"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "dates",
        accessorKey: "start_date",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("dates")} />,
        cell: ({ row: { original: ride } }) => {
          const start = formatDate(ride.start_date, locale);
          return ride.end_date === null
            ? t("from", { start })
            : t("range", { start, end: formatDate(ride.end_date, locale) });
        },
        meta: { headerTitle: t("dates"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => <DataGridColumnHeader column={column} title={tFields("status")} />,
        cell: ({ row: { original: ride } }) => (
          <div className="flex flex-col items-start gap-1">
            <RideStateBadge state={rideState(ride, today, sessionOf(ride)?.end_date)} />
            {ride.status === "pending" && ride.replaces_id !== null && (
              <span className="text-xs text-muted-foreground">{t("replaces")}</span>
            )}
          </div>
        ),
        meta: {
          headerTitle: tFields("status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: TRANSPORT_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row: { original: ride } }) => {
          const session = sessionOf(ride);
          return (
            <AssignmentRowActions
              ride={ride}
              today={today}
              isSessionOpen={!session || !LOCKED_SESSION_STATUSES.includes(session.status)}
              onAction={onAction}
            />
          );
        },
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ];
  }, [t, tFields, locale, today, linksRoutes, sessionOf, onAction]);
}
