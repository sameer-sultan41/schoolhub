"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";
import { Ban, Eye } from "lucide-react";

import { useLeaveDates } from "@/features/attendance/leave/use-leave-dates";
import { RequestStatusBadge } from "@/features/attendance/request-status-badge";
import { useStaffStepKindLabel } from "@/features/hr/staff-approval-chain";
import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import { todayInZone } from "@/lib/school-day";
import type { StaffLeaveRequestRecord } from "@/services";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";
import { MY_LEAVE_ACTIONS_COLUMN_ID } from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import {
  currentStep,
  isCancellable,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-helper";

/**
 * My leave's columns; the sortable id is `dates` (`MY_LEAVE_SORT_FIELD`). Cancel shows on a
 * pending or approved request that has not started, to a holder of `hr.leave-request.update`
 * (`canCancel`), once the school's date is known; the server checks the same. Memoized on its inputs, so callers pass
 * `useCallback`-stable handlers.
 */
export function useMyRequestsColumns(
  canCancel: boolean,
  onOpen: (request: StaffLeaveRequestRecord) => void,
  onCancel: (request: StaffLeaveRequestRecord) => void,
): ColumnDef<StaffLeaveRequestRecord>[] {
  const t = useTranslations("hr.myLeave");
  const kindLabel = useStaffStepKindLabel();
  const locale = useLocale();
  const leaveDates = useLeaveDates();
  const { timeZone, isSettled } = useSchoolTimeZone();

  return useMemo<ColumnDef<StaffLeaveRequestRecord>[]>(() => {
    // Read once per render of the columns: a row that starts today is no longer cancellable.
    const today = todayInZone(timeZone);
    return [
      {
        id: "type",
        enableSorting: false,
        header: () => t("columns.type"),
        cell: ({ row }) => row.original.leave_type_name,
        meta: { headerTitle: t("columns.type"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "dates",
        accessorKey: "start_date",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("columns.dates")} />,
        cell: ({ row }) => leaveDates(row.original),
        meta: { headerTitle: t("columns.dates"), skeleton: <Skeleton className="h-4 w-40" /> },
      },
      {
        id: "days",
        enableSorting: false,
        header: () => t("columns.days"),
        cell: ({ row }) => formatLeaveDays(row.original.days_count, locale),
        meta: { headerTitle: t("columns.days"), skeleton: <Skeleton className="h-4 w-8" /> },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("columns.status"),
        cell: ({ row }) => <RequestStatusBadge status={row.original.status} />,
        meta: {
          headerTitle: t("columns.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        // Who the request waits on now: the step's assignee, or the kind of approver it needs.
        id: "currentStep",
        enableSorting: false,
        header: () => t("columns.currentStep"),
        cell: ({ row }) => {
          const step = currentStep(row.original);
          if (!step) return EMPTY_VALUE;
          const who = step.assignee_name ?? kindLabel(step);
          return t("stepOf", {
            level: step.level,
            total: row.original.approvals.length,
            who,
          });
        },
        meta: {
          headerTitle: t("columns.currentStep"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: MY_LEAVE_ACTIONS_COLUMN_ID,
        enableSorting: false,
        enableHiding: false,
        header: () => <span className="sr-only">{t("columns.actions")}</span>,
        cell: ({ row }) => {
          const request = row.original;
          const names = {
            type: request.leave_type_name,
            from: formatDate(request.start_date, locale),
          };
          return (
            <div className="flex items-center gap-1">
              <Button
                variant="ghost"
                mode="icon"
                size="sm"
                aria-label={t("actions.open", names)}
                onClick={() => {
                  onOpen(request);
                }}
              >
                <Eye className="size-4" aria-hidden="true" />
              </Button>
              {canCancel && isSettled && isCancellable(request, today) && (
                <Button
                  variant="destructive"
                  appearance="light"
                  mode="icon"
                  size="sm"
                  aria-label={t("actions.cancel", names)}
                  onClick={() => {
                    onCancel(request);
                  }}
                >
                  <Ban className="size-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          );
        },
        meta: {
          headerTitle: t("columns.actions"),
          skeleton: <Skeleton className="h-8 w-16" />,
        },
      },
    ];
  }, [t, kindLabel, locale, leaveDates, timeZone, isSettled, canCancel, onOpen, onCancel]);
}
