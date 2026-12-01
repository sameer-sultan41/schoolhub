"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import {
  DELIVERY_STATUS_BADGE,
  DELIVERY_STATUS_LABEL_KEY,
  NOTIFICATION_CHANNEL_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { CommunicationStatusBadge } from "@/features/communication/communication-status-badge";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDateTime } from "@/lib/helpers";
import type { DeliveryLogRow } from "@/services";

/**
 * The delivery log's columns; `created_at` and `last_attempt_at` sort. The recipient is the
 * address as stored, masked when written; the list carries no message text.
 */
export function useDeliveryColumns(): ColumnDef<DeliveryLogRow>[] {
  const t = useTranslations("communication.delivery");
  const tCommunication = useTranslations("communication");
  const locale = useLocale();

  return useMemo<ColumnDef<DeliveryLogRow>[]>(
    () => [
      {
        id: "created_at",
        accessorKey: "created_at",
        enableHiding: false,
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.createdAt")} />
        ),
        cell: ({ row }) => formatDateTime(row.original.created_at, locale),
        meta: { headerTitle: t("columns.createdAt"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "channel",
        enableSorting: false,
        header: () => t("columns.channel"),
        cell: ({ row }) =>
          enumLabel(tCommunication, NOTIFICATION_CHANNEL_LABEL_KEY, row.original.channel),
        meta: { headerTitle: t("columns.channel"), skeleton: <Skeleton className="h-4 w-16" /> },
      },
      {
        id: "template_code",
        enableSorting: false,
        header: () => t("columns.template"),
        cell: ({ row }) => (
          <code dir="ltr" className="text-xs">
            {row.original.template_code ?? EMPTY_VALUE}
          </code>
        ),
        meta: { headerTitle: t("columns.template"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: "recipient",
        enableSorting: false,
        header: () => t("columns.recipient"),
        cell: ({ row }) => <span dir="ltr">{row.original.recipient_address || EMPTY_VALUE}</span>,
        meta: { headerTitle: t("columns.recipient"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("columns.status"),
        cell: ({ row }) => (
          <CommunicationStatusBadge
            status={row.original.status}
            labels={DELIVERY_STATUS_LABEL_KEY}
            variants={DELIVERY_STATUS_BADGE}
          />
        ),
        meta: {
          headerTitle: t("columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      {
        id: "attempts",
        enableSorting: false,
        header: () => t("columns.attempts"),
        cell: ({ row }) => row.original.attempts.toLocaleString(locale),
        meta: { headerTitle: t("columns.attempts"), skeleton: <Skeleton className="h-4 w-6" /> },
      },
      {
        id: "last_attempt_at",
        accessorKey: "last_attempt_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.lastAttempt")} />
        ),
        cell: ({ row }) =>
          row.original.last_attempt_at
            ? formatDateTime(row.original.last_attempt_at, locale)
            : EMPTY_VALUE,
        meta: {
          headerTitle: t("columns.lastAttempt"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
    ],
    [t, tCommunication, locale],
  );
}
