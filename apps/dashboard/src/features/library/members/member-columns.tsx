"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { Paths } from "@/config/paths";
import {
  MEMBER_STATUS_LABEL_KEY,
  MEMBER_STATUS_VARIANT,
  MEMBER_TYPE_LABEL_KEY,
} from "@/features/library/shared/circulation-labels";
import { EnumBadge } from "@/features/library/shared/enum-badge";
import { RowTextAction } from "@/features/library/shared/row-text-action";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import type { LibraryMemberRecord } from "@/services";
import { MEMBER_URL_KEY } from "@/services/modules/library/issues/book-issues-constant";
import { MEMBERS_ACTIONS_COLUMN_ID } from "@/services/modules/library/members/members-constant";

export interface MemberColumnsOptions {
  canUpdate: boolean;
  /** Whether to link each member to their loans and to their fines. */
  canReadLoans: boolean;
  canReadFines: boolean;
  onEdit: (member: LibraryMemberRecord) => void;
  onChangeStatus: (member: LibraryMemberRecord) => void;
}

const memberListPath = (path: string, memberId: string) =>
  `${path}?${new URLSearchParams({ [MEMBER_URL_KEY]: memberId }).toString()}`;

/** The members table's columns; sortable ids are the keys of `MEMBERS_SORT_FIELD`. Memoized on its
 * inputs, so callers pass stable handlers. */
export function useMemberColumns({
  canUpdate,
  canReadLoans,
  canReadFines,
  onEdit,
  onChangeStatus,
}: MemberColumnsOptions): ColumnDef<LibraryMemberRecord>[] {
  const t = useTranslations("library");
  const locale = useLocale();

  return useMemo<ColumnDef<LibraryMemberRecord>[]>(
    () => [
      {
        id: "name",
        enableSorting: false,
        enableHiding: false,
        header: () => t("members.columns.name"),
        cell: ({ row }) => <bdi className="font-medium">{row.original.member_name}</bdi>,
        meta: {
          headerTitle: t("members.columns.name"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "member_no",
        accessorKey: "member_no",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("members.columns.number")} />
        ),
        cell: ({ row }) => <bdi>{row.original.member_no}</bdi>,
        meta: {
          headerTitle: t("members.columns.number"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "member_type",
        accessorKey: "member_type",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("members.columns.type")} />
        ),
        cell: ({ row }) => enumLabel(t, MEMBER_TYPE_LABEL_KEY, row.original.member_type),
        meta: {
          headerTitle: t("members.columns.type"),
          skeleton: <Skeleton className="h-4 w-16" />,
        },
      },
      {
        id: "max_books",
        enableSorting: false,
        header: () => t("members.columns.maxBooks"),
        cell: ({ row }) => row.original.max_books ?? EMPTY_VALUE,
        meta: {
          headerTitle: t("members.columns.maxBooks"),
          skeleton: <Skeleton className="h-4 w-8" />,
        },
      },
      {
        id: "max_loan_days",
        enableSorting: false,
        header: () => t("members.columns.maxLoanDays"),
        cell: ({ row }) => row.original.max_loan_days ?? EMPTY_VALUE,
        meta: {
          headerTitle: t("members.columns.maxLoanDays"),
          skeleton: <Skeleton className="h-4 w-8" />,
        },
      },
      {
        id: "joined_on",
        accessorKey: "joined_on",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("members.columns.joined")} />
        ),
        cell: ({ row }) => formatDate(row.original.joined_on, locale),
        meta: {
          headerTitle: t("members.columns.joined"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("members.columns.status")} />
        ),
        cell: ({ row }) =>
          row.original.status ? (
            <EnumBadge
              value={row.original.status}
              labels={MEMBER_STATUS_LABEL_KEY}
              variants={MEMBER_STATUS_VARIANT}
            />
          ) : (
            EMPTY_VALUE
          ),
        meta: {
          headerTitle: t("members.columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      {
        id: MEMBERS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const member = row.original;
          const names = { name: member.member_name };
          const isActive = member.status === "active";
          return (
            <div className="flex items-center gap-1">
              {canUpdate && (
                <>
                  <RowTextAction
                    text={t("members.actions.edit")}
                    label={t("members.actions.editRow", names)}
                    onClick={() => {
                      onEdit(member);
                    }}
                  />
                  <RowTextAction
                    destructive={isActive}
                    text={t(isActive ? "members.suspend.confirm" : "members.reinstate.confirm")}
                    label={t(
                      isActive ? "members.actions.suspendRow" : "members.actions.reinstateRow",
                      names,
                    )}
                    onClick={() => {
                      onChangeStatus(member);
                    }}
                  />
                </>
              )}
              {canReadLoans && (
                <Link
                  href={memberListPath(Paths.LIBRARY_LOANS, member.id)}
                  className="px-2 text-sm text-primary hover:underline"
                  aria-label={t("members.actions.loansRow", names)}
                >
                  {t("nav.loans")}
                </Link>
              )}
              {canReadFines && (
                <Link
                  href={memberListPath(Paths.LIBRARY_FINES, member.id)}
                  className="px-2 text-sm text-primary hover:underline"
                  aria-label={t("members.actions.finesRow", names)}
                >
                  {t("nav.fines")}
                </Link>
              )}
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-40" /> },
      },
    ],
    [t, locale, canUpdate, canReadLoans, canReadFines, onEdit, onChangeStatus],
  );
}
