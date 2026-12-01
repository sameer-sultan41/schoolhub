"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import {
  NOTICE_STATUS_BADGE,
  NOTICE_STATUS_LABEL_KEY,
  NOTICE_TYPE_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { CommunicationStatusBadge } from "@/features/communication/communication-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import type { NoticeRecord } from "@/services";

/**
 * The notices table's columns; `created_at` is the sortable id. The lifecycle (Edit, Submit,
 * Approve and publish, Return to draft, Download) is in the detail sheet a row opens.
 */
export function useNoticeColumns(): ColumnDef<NoticeRecord>[] {
  const t = useTranslations("communication");
  const locale = useLocale();

  return useMemo<ColumnDef<NoticeRecord>[]>(
    () => [
      {
        // Blank until published: the number is allocated at publish.
        id: "notice_no",
        enableSorting: false,
        header: () => t("notices.columns.number"),
        cell: ({ row }) => (
          <span className="font-mono">{row.original.notice_no ?? EMPTY_VALUE}</span>
        ),
        meta: {
          headerTitle: t("notices.columns.number"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "title",
        enableSorting: false,
        enableHiding: false,
        header: () => t("notices.columns.title"),
        cell: ({ row }) => (
          <span className="line-clamp-2 max-w-xs font-medium whitespace-normal text-foreground">
            {row.original.title}
          </span>
        ),
        meta: {
          headerTitle: t("notices.columns.title"),
          skeleton: <Skeleton className="h-4 w-40" />,
        },
      },
      {
        id: "type",
        enableSorting: false,
        header: () => t("notices.columns.type"),
        cell: ({ row }) =>
          enumLabel(t, NOTICE_TYPE_LABEL_KEY, row.original.notice_type ?? "general"),
        meta: {
          headerTitle: t("notices.columns.type"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("notices.columns.status"),
        cell: ({ row }) => (
          <CommunicationStatusBadge
            status={row.original.status}
            labels={NOTICE_STATUS_LABEL_KEY}
            variants={NOTICE_STATUS_BADGE}
          />
        ),
        meta: {
          headerTitle: t("notices.columns.status"),
          skeleton: <Skeleton className="h-5 w-24 rounded-full" />,
        },
      },
      {
        id: "acknowledgment",
        enableSorting: false,
        header: () => t("notices.columns.acknowledgment"),
        cell: ({ row }) =>
          row.original.requires_acknowledgment
            ? t("notices.ack.required")
            : t("notices.ack.notRequired"),
        meta: {
          headerTitle: t("notices.columns.acknowledgment"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "published_at",
        enableSorting: false,
        header: () => t("notices.columns.publishedAt"),
        cell: ({ row }) =>
          row.original.published_at ? formatDate(row.original.published_at, locale) : EMPTY_VALUE,
        meta: {
          headerTitle: t("notices.columns.publishedAt"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "created_at",
        accessorKey: "created_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("notices.columns.createdAt")} />
        ),
        cell: ({ row }) => formatDate(row.original.created_at, locale),
        meta: {
          headerTitle: t("notices.columns.createdAt"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
    ],
    [t, locale],
  );
}
