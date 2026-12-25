"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import {
  LOAN_STATUS_LABEL_KEY,
  LOAN_STATUS_VARIANT,
} from "@/features/library/shared/circulation-labels";
import { EnumBadge } from "@/features/library/shared/enum-badge";
import { MemberListLink } from "@/features/library/shared/member-list-link";
import { NameWithNumber } from "@/features/library/shared/name-with-number";
import { RowTextAction } from "@/features/library/shared/row-text-action";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { BookIssueRecord } from "@/services";
import { LOANS_ACTIONS_COLUMN_ID } from "@/services/modules/library/issues/book-issues-constant";
import { endedLoanFine, isOpenLoan } from "@/services/modules/library/issues/book-issues-helper";

export interface LoanColumnsOptions {
  canRenew: boolean;
  canMarkLost: boolean;
  canAssess: boolean;
  /** Whether to link a loan whose fine the server drafted to its member's fines. */
  canReadFines: boolean;
  onRenew: (loan: BookIssueRecord) => void;
  onMarkLost: (loan: BookIssueRecord) => void;
  onAssess: (loan: BookIssueRecord) => void;
}

/** The loans table's columns; sortable ids are the keys of `LOANS_SORT_FIELD`. An action the API
 * always refuses is not offered. Memoized on its inputs, so callers pass stable handlers. */
export function useLoanColumns({
  canRenew,
  canMarkLost,
  canAssess,
  canReadFines,
  onRenew,
  onMarkLost,
  onAssess,
}: LoanColumnsOptions): ColumnDef<BookIssueRecord>[] {
  const t = useTranslations("library");
  const locale = useLocale();

  return useMemo<ColumnDef<BookIssueRecord>[]>(
    () => [
      {
        id: "book",
        enableSorting: false,
        enableHiding: false,
        header: () => t("loans.columns.book"),
        cell: ({ row }) => (
          <NameWithNumber name={row.original.book_title} number={row.original.accession_no} />
        ),
        meta: {
          headerTitle: t("loans.columns.book"),
          skeleton: <Skeleton className="h-8 w-40" />,
        },
      },
      {
        id: "member",
        enableSorting: false,
        header: () => t("loans.columns.member"),
        cell: ({ row }) => (
          <NameWithNumber name={row.original.member_name} number={row.original.member_no} />
        ),
        meta: {
          headerTitle: t("loans.columns.member"),
          skeleton: <Skeleton className="h-8 w-32" />,
        },
      },
      {
        id: "issued_on",
        accessorKey: "issued_on",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("loans.columns.issued")} />
        ),
        cell: ({ row }) => formatDate(row.original.issued_on, locale),
        meta: {
          headerTitle: t("loans.columns.issued"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "due_on",
        accessorKey: "due_on",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("loans.columns.due")} />
        ),
        cell: ({ row }) => formatDate(row.original.due_on, locale),
        meta: {
          headerTitle: t("loans.columns.due"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "returned_on",
        accessorKey: "returned_on",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("loans.columns.returned")} />
        ),
        cell: ({ row }) =>
          row.original.returned_on ? formatDate(row.original.returned_on, locale) : EMPTY_VALUE,
        meta: {
          headerTitle: t("loans.columns.returned"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "renewals",
        enableSorting: false,
        header: () => t("loans.columns.renewals"),
        cell: ({ row }) => row.original.renewals_count,
        meta: {
          headerTitle: t("loans.columns.renewals"),
          skeleton: <Skeleton className="h-4 w-8" />,
        },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("loans.columns.status"),
        cell: ({ row }) => (
          <EnumBadge
            value={row.original.status}
            labels={LOAN_STATUS_LABEL_KEY}
            variants={LOAN_STATUS_VARIANT}
          />
        ),
        meta: {
          headerTitle: t("loans.columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      {
        id: LOANS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const loan = row.original;
          const names = { title: loan.book_title, number: loan.accession_no };
          return (
            <div className="flex items-center gap-1">
              {canRenew && loan.status === "issued" && (
                <RowTextAction
                  text={t("loans.actions.renew")}
                  label={t("loans.actions.renewRow", names)}
                  onClick={() => {
                    onRenew(loan);
                  }}
                />
              )}
              {canMarkLost && isOpenLoan(loan.status) && (
                <RowTextAction
                  destructive
                  text={t("loans.actions.markLost")}
                  label={t("loans.actions.markLostRow", names)}
                  onClick={() => {
                    onMarkLost(loan);
                  }}
                />
              )}
              {canAssess && endedLoanFine(loan) === "add" && (
                <RowTextAction
                  text={t("loans.actions.assess")}
                  label={t("loans.actions.assessRow", names)}
                  onClick={() => {
                    onAssess(loan);
                  }}
                />
              )}
              {canReadFines && endedLoanFine(loan) === "drafted" && (
                <MemberListLink
                  path={Paths.LIBRARY_FINES}
                  memberId={loan.member_id}
                  text={t("nav.fines")}
                  label={t("members.actions.finesRow", { name: loan.member_name })}
                />
              )}
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-28" /> },
      },
    ],
    [t, locale, canRenew, canMarkLost, canAssess, canReadFines, onRenew, onMarkLost, onAssess],
  );
}
