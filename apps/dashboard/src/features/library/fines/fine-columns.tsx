"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import {
  FINE_STATUS_LABEL_KEY,
  FINE_STATUS_VARIANT,
  FINE_TYPE_LABEL_KEY,
} from "@/features/library/shared/circulation-labels";
import { EnumBadge } from "@/features/library/shared/enum-badge";
import { NameWithNumber } from "@/features/library/shared/name-with-number";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { StaffLibraryFineRecord } from "@/services";
import { LIBRARY_FINES_ACTIONS_COLUMN_ID } from "@/services/modules/library/fines/library-fines-constant";
import { isAccruing, isUnpriced } from "@/services/modules/library/fines/library-fines-helper";
import { fineNoteId, FineRowActions, type FineActionsOptions } from "./fine-row-actions";
import { PostedFineLink } from "./posted-fine-link";

/** The fines table's columns; sortable ids are the keys of `LIBRARY_FINES_SORT_FIELD`. Memoized on
 * its inputs, so callers pass stable handlers. */
export function useFineColumns({
  viewerId,
  canEdit,
  canPost,
  canWaive,
  onEdit,
  onPost,
  onWaive,
}: FineActionsOptions): ColumnDef<StaffLibraryFineRecord>[] {
  const t = useTranslations("library");
  const locale = useLocale();

  return useMemo<ColumnDef<StaffLibraryFineRecord>[]>(
    () => [
      {
        id: "member",
        enableSorting: false,
        enableHiding: false,
        header: () => t("fines.columns.member"),
        cell: ({ row }) => (
          <NameWithNumber name={row.original.member_name} number={row.original.member_no} />
        ),
        meta: {
          headerTitle: t("fines.columns.member"),
          skeleton: <Skeleton className="h-8 w-32" />,
        },
      },
      {
        id: "book",
        enableSorting: false,
        header: () => t("fines.columns.book"),
        cell: ({ row }) => (
          <NameWithNumber name={row.original.book_title} number={row.original.accession_no} />
        ),
        meta: {
          headerTitle: t("fines.columns.book"),
          skeleton: <Skeleton className="h-8 w-40" />,
        },
      },
      {
        id: "type",
        enableSorting: false,
        header: () => t("fines.columns.type"),
        cell: ({ row }) => enumLabel(t, FINE_TYPE_LABEL_KEY, row.original.fine_type),
        meta: {
          headerTitle: t("fines.columns.type"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "amount",
        accessorKey: "amount",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fines.columns.amount")} />
        ),
        cell: ({ row }) => (
          <span className="block text-end tabular-nums">
            {formatMoney(locale, row.original.amount)}
          </span>
        ),
        meta: {
          headerTitle: t("fines.columns.amount"),
          skeleton: <Skeleton className="ms-auto h-4 w-16" />,
        },
      },
      {
        id: "created_at",
        accessorKey: "created_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("fines.columns.raised")} />
        ),
        cell: ({ row }) => formatDate(row.original.created_at, locale),
        meta: {
          headerTitle: t("fines.columns.raised"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "status",
        enableSorting: false,
        // The reason its actions wait is described here, so the column is always shown.
        enableHiding: false,
        header: () => t("fines.columns.status"),
        cell: ({ row }) => {
          const fine = row.original;
          const waiting = isAccruing(fine);
          return (
            <div className="space-y-1">
              <EnumBadge
                value={fine.status}
                labels={FINE_STATUS_LABEL_KEY}
                variants={FINE_STATUS_VARIANT}
              />
              {(waiting || isUnpriced(fine)) && (
                <p id={fineNoteId(fine.id)} className="max-w-56 text-xs text-muted-foreground">
                  {t(waiting ? "fines.accruing" : "fines.unpriced")}
                </p>
              )}
              {fine.posted_fine_id !== null && fine.student_id !== null && (
                <p>
                  <PostedFineLink studentId={fine.student_id} studentName={fine.member_name} />
                </p>
              )}
              {fine.waived_reason && (
                <p dir="auto" className="line-clamp-2 max-w-56 text-xs text-muted-foreground">
                  {fine.waived_reason}
                </p>
              )}
            </div>
          );
        },
        meta: {
          headerTitle: t("fines.columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      {
        id: LIBRARY_FINES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <FineRowActions
            fine={row.original}
            viewerId={viewerId}
            canEdit={canEdit}
            canPost={canPost}
            canWaive={canWaive}
            onEdit={onEdit}
            onPost={onPost}
            onWaive={onWaive}
          />
        ),
        meta: { skeleton: <Skeleton className="h-7 w-28" /> },
      },
    ],
    [t, locale, viewerId, canEdit, canPost, canWaive, onEdit, onPost, onWaive],
  );
}
