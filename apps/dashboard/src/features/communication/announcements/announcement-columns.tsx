"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import {
  ANNOUNCEMENT_STATUS_BADGE,
  ANNOUNCEMENT_STATUS_LABEL_KEY,
} from "@/features/communication/communication-labels";
import { CommunicationStatusBadge } from "@/features/communication/communication-status-badge";
import { useDescribeAudience } from "@/features/communication/audience/audience-summary";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { AnnouncementRecord } from "@/services";
import {
  canDeleteAnnouncement,
  canEditAnnouncement,
  canPublishAnnouncement,
} from "@/services/modules/announcements/announcements-helper";

import { useCampusName } from "./use-campus-name";

export type AnnouncementAction = "edit" | "delete" | "publish";

/** Publish is the row's main action; Delete is quiet until its own confirm (`outline-danger`). */
export const ANNOUNCEMENT_ACTION_VARIANT = {
  edit: "outline",
  publish: "primary",
  delete: "outline-danger",
} as const satisfies Record<AnnouncementAction, string>;

export interface AnnouncementRowPermissions {
  canUpdate: boolean;
  canDelete: boolean;
  canPublish: boolean;
}

/** Which actions a viewer may take on `record`: the key **and** the record's state (G2). */
export function announcementActions(
  record: AnnouncementRecord,
  { canUpdate, canDelete, canPublish }: AnnouncementRowPermissions,
): AnnouncementAction[] {
  const actions: AnnouncementAction[] = [];
  if (canUpdate && canEditAnnouncement(record)) actions.push("edit");
  if (canPublish && canPublishAnnouncement(record)) actions.push("publish");
  if (canDelete && canDeleteAnnouncement(record)) actions.push("delete");
  return actions;
}

/** A row's audience in words. Its own component, so the class list loading re-renders the cell
 * and not the columns (a new `cell` function would remount every row). */
function AudienceText({ record }: { record: AnnouncementRecord }) {
  return useDescribeAudience()(record);
}

/** A row's campus name, a component for the same reason as `AudienceText`. */
function CampusText({ campusId }: { campusId: string | null | undefined }) {
  return useCampusName()(campusId);
}

/**
 * The announcements table's columns; `created_at` is the sortable id. Edit shows on a draft or
 * scheduled row (`.update`), Delete on a draft (`.delete`), Publish on anything not yet published
 * or archived (`.publish`); the server enforces each again. `onAction` must be `useCallback`-stable.
 */
export function useAnnouncementColumns(
  permissions: AnnouncementRowPermissions,
  onAction: (action: AnnouncementAction, record: AnnouncementRecord) => void,
): ColumnDef<AnnouncementRecord>[] {
  const t = useTranslations("communication.announcements");
  const locale = useLocale();
  const { canUpdate, canDelete, canPublish } = permissions;

  return useMemo<ColumnDef<AnnouncementRecord>[]>(
    () => [
      {
        id: "title",
        enableSorting: false,
        enableHiding: false,
        header: () => t("columns.title"),
        cell: ({ row }) => (
          <span className="flex max-w-xs flex-col gap-1 whitespace-normal">
            <span className="line-clamp-2 font-medium text-foreground">{row.original.title}</span>
            {row.original.is_emergency && (
              <Badge variant="destructive" appearance="light" className="w-fit">
                {t("emergency")}
              </Badge>
            )}
          </span>
        ),
        meta: { headerTitle: t("columns.title"), skeleton: <Skeleton className="h-4 w-40" /> },
      },
      {
        id: "audience",
        enableSorting: false,
        header: () => t("columns.audience"),
        cell: ({ row }) => <AudienceText record={row.original} />,
        meta: { headerTitle: t("columns.audience"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: "campus",
        enableSorting: false,
        header: () => t("columns.campus"),
        cell: ({ row }) => <CampusText campusId={row.original.campus_id} />,
        meta: { headerTitle: t("columns.campus"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("columns.status"),
        cell: ({ row }) => (
          <CommunicationStatusBadge
            status={row.original.status}
            labels={ANNOUNCEMENT_STATUS_LABEL_KEY}
            variants={ANNOUNCEMENT_STATUS_BADGE}
          />
        ),
        meta: {
          headerTitle: t("columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      {
        id: "published_at",
        enableSorting: false,
        header: () => t("columns.publishedAt"),
        cell: ({ row }) =>
          row.original.published_at ? formatDate(row.original.published_at, locale) : EMPTY_VALUE,
        meta: {
          headerTitle: t("columns.publishedAt"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "created_at",
        accessorKey: "created_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.createdAt")} />
        ),
        cell: ({ row }) => formatDate(row.original.created_at, locale),
        meta: { headerTitle: t("columns.createdAt"), skeleton: <Skeleton className="h-4 w-24" /> },
      },
      {
        id: "actions",
        enableSorting: false,
        enableHiding: false,
        header: () => null,
        cell: ({ row }) => {
          const record = row.original;
          const actions = announcementActions(record, { canUpdate, canDelete, canPublish });
          return (
            <div className="flex flex-wrap items-center justify-end gap-1.5">
              {actions.map((action) => (
                <Button
                  key={action}
                  size="sm"
                  variant={ANNOUNCEMENT_ACTION_VARIANT[action]}
                  aria-label={t(`actions.${action}Row`, { title: record.title })}
                  onClick={() => {
                    onAction(action, record);
                  }}
                >
                  {t(`actions.${action}`)}
                </Button>
              ))}
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-32" /> },
      },
    ],
    [t, locale, canUpdate, canDelete, canPublish, onAction],
  );
}
