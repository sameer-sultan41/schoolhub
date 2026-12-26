"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { createSelectColumn, Skeleton } from "@schoolhub/ui";
import type { AuthenticatedUser } from "@schoolhub/types";

import { useLeaveDates } from "@/features/attendance/leave/use-leave-dates";
import type { StaffLeaveDecision, StaffLeaveRequestRecord } from "@/services";
import { formatLeaveDays } from "@/services/modules/leave-requests/leave-requests-helper";
import {
  APPROVALS_ACTIONS_COLUMN_ID,
  APPROVALS_COLUMN_IDS,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import {
  canOverrideStaffLeave,
  canRevokeStaffLeave,
  currentStep,
  isOwnStaffLeave,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-helper";
import { ApprovalRowActions, type ApprovalOverride } from "./approval-row-actions";

/** The columns about the step a request waits at. */
const STEP_COLUMN_IDS: readonly (string | undefined)[] = [
  APPROVALS_COLUMN_IDS.step,
  APPROVALS_COLUMN_IDS.assignee,
];

export interface ApprovalColumnsOptions {
  user: AuthenticatedUser | undefined;
  /** The caller's own queue: every row waits on them, so it can be selected and decided. */
  isOwnQueue: boolean;
  /** The approved view: no step is waiting, so the step and its assignee are not shown. */
  isApprovedQueue: boolean;
  /** Holds `hr.leave-request.manage`: HR's menu shows on each pending or approved row. */
  canManage: boolean;
  /** Both must be `useCallback`-stable, so the memo holds. */
  onDecide: (request: StaffLeaveRequestRecord, action: StaffLeaveDecision) => void;
  onOverride: (request: StaffLeaveRequestRecord, action: ApprovalOverride) => void;
}

/**
 * The approvals queue's columns. In the caller's own queue a row can be selected for bulk
 * approval and carries Approve and Reject (the server listed it because its current step waits
 * on them); a holder of `hr.leave-request.manage` also gets the override menu on any pending
 * request they did not file, and "Take back leave" on approved leave that is not their own. The
 * API enforces each of these.
 */
export function useApprovalColumns({
  user,
  isOwnQueue,
  isApprovedQueue,
  canManage,
  onDecide,
  onOverride,
}: ApprovalColumnsOptions): ColumnDef<StaffLeaveRequestRecord>[] {
  const t = useTranslations("hr");
  const locale = useLocale();
  const leaveDates = useLeaveDates();

  return useMemo<ColumnDef<StaffLeaveRequestRecord>[]>(() => {
    const columns: ColumnDef<StaffLeaveRequestRecord>[] = [
      {
        id: APPROVALS_COLUMN_IDS.staff,
        enableSorting: false,
        header: () => t("approvals.columns.staff"),
        cell: ({ row }) => (
          <span className="block">
            <span className="block">{row.original.staff_name}</span>
            <span className="block text-xs text-muted-foreground">
              {row.original.employee_number}
            </span>
          </span>
        ),
        meta: {
          headerTitle: t("approvals.columns.staff"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: APPROVALS_COLUMN_IDS.type,
        enableSorting: false,
        header: () => t("approvals.columns.type"),
        cell: ({ row }) => row.original.leave_type_name,
        meta: {
          headerTitle: t("approvals.columns.type"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: APPROVALS_COLUMN_IDS.dates,
        enableSorting: false,
        header: () => t("approvals.columns.dates"),
        cell: ({ row }) => leaveDates(row.original),
        meta: {
          headerTitle: t("approvals.columns.dates"),
          skeleton: <Skeleton className="h-4 w-40" />,
        },
      },
      {
        id: APPROVALS_COLUMN_IDS.days,
        enableSorting: false,
        header: () => t("approvals.columns.days"),
        cell: ({ row }) => formatLeaveDays(row.original.days_count, locale),
        meta: {
          headerTitle: t("approvals.columns.days"),
          skeleton: <Skeleton className="h-4 w-8" />,
        },
      },
      {
        // Which step of the chain the request waits at, out of the chain's length.
        id: APPROVALS_COLUMN_IDS.step,
        enableSorting: false,
        header: () => t("approvals.columns.step"),
        cell: ({ row }) =>
          t("approvals.stepOf", {
            level: row.original.current_approval_level,
            total: row.original.approvals.length,
          }),
        meta: {
          headerTitle: t("approvals.columns.step"),
          skeleton: <Skeleton className="h-4 w-12" />,
        },
      },
      {
        // A step with no named assignee is open to any holder of its key.
        id: APPROVALS_COLUMN_IDS.assignee,
        enableSorting: false,
        header: () => t("approvals.columns.assignee"),
        cell: ({ row }) => currentStep(row.original)?.assignee_name ?? t("approvals.unassigned"),
        meta: {
          headerTitle: t("approvals.columns.assignee"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: APPROVALS_ACTIONS_COLUMN_ID,
        header: () => <span className="sr-only">{t("approvals.columns.actions")}</span>,
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const request = row.original;
          const canDecide = isOwnQueue && !isOwnStaffLeave(request, user);
          const canOverride = canOverrideStaffLeave(request, user, canManage);
          const canRevoke = canRevokeStaffLeave(request, user, canManage);
          if (!canDecide && !canOverride && !canRevoke) return null;
          return (
            <ApprovalRowActions
              request={request}
              canDecide={canDecide}
              canOverride={canOverride}
              canRevoke={canRevoke}
              onDecide={onDecide}
              onOverride={onOverride}
            />
          );
        },
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ];
    if (isApprovedQueue) return columns.filter(({ id }) => !STEP_COLUMN_IDS.includes(id));
    if (!isOwnQueue) return columns;
    return [
      createSelectColumn<StaffLeaveRequestRecord>({
        selectAll: t("approvals.select.all"),
        selectRow: t("approvals.select.row"),
        skeleton: <Skeleton className="size-4" />,
      }),
      ...columns,
    ];
  }, [t, locale, leaveDates, user, isOwnQueue, isApprovedQueue, canManage, onDecide, onOverride]);
}
