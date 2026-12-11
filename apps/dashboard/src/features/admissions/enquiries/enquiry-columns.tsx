"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";
import { Ban, Eye, UserPlus } from "lucide-react";

import { RowIconButton } from "@/features/admissions/row-icon-button";
import {
  ENQUIRY_SOURCE_LABEL_KEY,
  ENQUIRY_STATUS_STYLE,
} from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import type { EnquiryRecord } from "@/services";
import { ENQUIRIES_ACTIONS_COLUMN_ID } from "@/services/modules/admissions/enquiries/enquiries-constant";
import { isEnquiryOpen } from "@/services/modules/admissions/enquiries/enquiries-helper";

/** What the viewer may do, and the handlers for it; the handlers must be `useCallback`-stable,
 * since the columns are memoized on them. */
export interface EnquiryRowActions {
  canConvert: boolean;
  canUpdate: boolean;
  onView: (record: EnquiryRecord) => void;
  onConvert: (record: EnquiryRecord) => void;
  onClose: (record: EnquiryRecord) => void;
}

/**
 * The enquiries table's columns; the sortable ids are `ENQUIRIES_SORT_FIELD`'s keys. The phone
 * is the stored E.164 value. Convert and Close show only on an open (new or contacted) enquiry,
 * since the API refuses a converted or closed one.
 */
export function useEnquiryColumns(actions: EnquiryRowActions): ColumnDef<EnquiryRecord>[] {
  const t = useTranslations("admissions");
  const locale = useLocale();
  const { canConvert, canUpdate, onView, onConvert, onClose } = actions;

  return useMemo<ColumnDef<EnquiryRecord>[]>(
    () => [
      {
        id: "enquirer_name",
        accessorKey: "enquirer_name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("enquiries.columns.enquirer")} />
        ),
        cell: ({ row }) => (
          <span className="font-medium text-foreground">{row.original.enquirer_name}</span>
        ),
        meta: {
          headerTitle: t("enquiries.columns.enquirer"),
          skeleton: <Skeleton className="h-4 w-36" />,
        },
      },
      {
        id: "phone",
        enableSorting: false,
        header: () => t("enquiries.columns.phone"),
        cell: ({ row }) => (
          <span className="tabular-nums" dir="ltr">
            {row.original.phone}
          </span>
        ),
        meta: {
          headerTitle: t("enquiries.columns.phone"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "child",
        enableSorting: false,
        header: () => t("enquiries.columns.child"),
        cell: ({ row }) => row.original.child_name || EMPTY_VALUE,
        meta: {
          headerTitle: t("enquiries.columns.child"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "source",
        enableSorting: false,
        header: () => t("enquiries.columns.source"),
        cell: ({ row }) => enumLabel(t, ENQUIRY_SOURCE_LABEL_KEY, row.original.source ?? "walk_in"),
        meta: {
          headerTitle: t("enquiries.columns.source"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("enquiries.columns.status")} />
        ),
        cell: ({ row }) => (
          <AdmissionsStatusBadge
            status={row.original.status ?? "new"}
            style={ENQUIRY_STATUS_STYLE}
          />
        ),
        meta: {
          headerTitle: t("enquiries.columns.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: "created_at",
        accessorKey: "created_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("enquiries.columns.received")} />
        ),
        cell: ({ row }) => formatDate(row.original.created_at, locale),
        meta: {
          headerTitle: t("enquiries.columns.received"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: ENQUIRIES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          const name = record.enquirer_name;
          const open = isEnquiryOpen(record);
          return (
            <div className="flex items-center gap-1">
              <RowIconButton
                label={t("enquiries.actions.viewRow", { name })}
                icon={Eye}
                onClick={() => {
                  onView(record);
                }}
              />
              {canConvert && open && (
                <RowIconButton
                  label={t("enquiries.actions.convertRow", { name })}
                  icon={UserPlus}
                  onClick={() => {
                    onConvert(record);
                  }}
                />
              )}
              {canUpdate && open && (
                <RowIconButton
                  label={t("enquiries.actions.closeRow", { name })}
                  icon={Ban}
                  onClick={() => {
                    onClose(record);
                  }}
                />
              )}
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-24" /> },
      },
    ],
    [t, locale, canConvert, canUpdate, onView, onConvert, onClose],
  );
}
