"use client";

import { useCallback, useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Button, Skeleton } from "@schoolhub/ui";
import type { AuthenticatedUser } from "@schoolhub/types";

import { decisionActionsColumn } from "@/components/decision-actions-column";
import { LateRegisterCounts } from "@/features/attendance/corrections/late-register-counts";
import { RequestStatusBadge } from "@/features/attendance/request-status-badge";
import { canDecidePending, isViewer } from "@/lib/approval-queue";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { CorrectionAction, LateRegisterRecord } from "@/services";
import { LATE_REGISTERS_ACTIONS_COLUMN_ID } from "@/services/modules/late-registers/late-registers-constant";

/** Whether Approve and Reject are offered: pending, and sent by someone else. */
export function canDecideLateRegister(
  record: LateRegisterRecord,
  user: AuthenticatedUser | undefined,
  canApprove: boolean,
): boolean {
  return canDecidePending(record, user, canApprove) && !isViewer(record.requested_by, user);
}

/** A late register's name: its class and section, as My registers shows it. */
export function useLateRegisterName() {
  const t = useTranslations("attendance");
  return useCallback(
    (record: LateRegisterRecord) =>
      t("register.mine.sectionLabel", {
        className: record.class_name,
        section: record.section_name,
      }),
    [t],
  );
}

export interface LateRegisterColumnsOptions {
  user: AuthenticatedUser | undefined;
  canApprove: boolean;
  /** Both must be `useCallback`-stable. */
  onOpen: (record: LateRegisterRecord) => void;
  onDecide: (record: LateRegisterRecord, action: CorrectionAction) => void;
}

/** The late-register queue's columns; the class opens the sheet with every student's mark. */
export function useLateRegisterColumns({
  user,
  canApprove,
  onOpen,
  onDecide,
}: LateRegisterColumnsOptions): ColumnDef<LateRegisterRecord>[] {
  const t = useTranslations("attendance");
  const locale = useLocale();
  const nameOf = useLateRegisterName();

  return useMemo<ColumnDef<LateRegisterRecord>[]>(() => {
    const column = (
      id: "class" | "date" | "period" | "marks" | "reason" | "sentBy" | "status",
      cell: NonNullable<ColumnDef<LateRegisterRecord>["cell"]>,
    ): ColumnDef<LateRegisterRecord> => ({
      id,
      enableSorting: false,
      enableHiding: id !== "class",
      header: () => t(`lateRegisters.columns.${id}`),
      cell,
      meta: {
        headerTitle: t(`lateRegisters.columns.${id}`),
        skeleton: <Skeleton className="h-4 w-28" />,
      },
    });
    return [
      column("class", ({ row }) => (
        <Button
          variant="ghost"
          size="sm"
          className="-ms-2"
          aria-label={t("lateRegisters.openRow", { name: nameOf(row.original) })}
          onClick={() => {
            onOpen(row.original);
          }}
        >
          {nameOf(row.original)}
        </Button>
      )),
      column("date", ({ row }) => formatDate(row.original.attendance_date, locale)),
      // Blank for a daily register.
      column("period", ({ row }) => row.original.period_name),
      column("marks", ({ row }) => <LateRegisterCounts counts={row.original.counts} />),
      column("reason", ({ row }) => (
        <span className="block max-w-64 whitespace-normal">{row.original.reason}</span>
      )),
      column("sentBy", ({ row }) => row.original.requested_by_name ?? EMPTY_VALUE),
      column("status", ({ row }) => (
        <span className="block space-y-1">
          <RequestStatusBadge status={row.original.status} />
          {row.original.reviewed_by_name && (
            <span className="block text-xs text-muted-foreground">
              {t("corrections.reviewedBy", { name: row.original.reviewed_by_name })}
            </span>
          )}
          {row.original.review_note && (
            <span className="block max-w-64 text-xs whitespace-normal text-muted-foreground">
              {row.original.review_note}
            </span>
          )}
        </span>
      )),
      decisionActionsColumn<LateRegisterRecord>({
        id: LATE_REGISTERS_ACTIONS_COLUMN_ID,
        header: t("corrections.columns.actions"),
        canDecide: (record) => canDecideLateRegister(record, user, canApprove),
        labels: (record) => {
          const named = {
            name: nameOf(record),
            date: formatDate(record.attendance_date, locale),
          };
          return {
            approve: t("lateRegisters.approveRow", named),
            reject: t("lateRegisters.rejectRow", named),
          };
        },
        onDecide,
      }),
    ];
  }, [t, locale, nameOf, user, canApprove, onOpen, onDecide]);
}
