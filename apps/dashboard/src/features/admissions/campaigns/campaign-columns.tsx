"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";
import { Ban, Copy, Globe, Pencil } from "lucide-react";
import type { LucideIcon } from "lucide-react";

import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import type { AdmissionCampaignRecord } from "@/services";
import { CAMPAIGNS_ACTIONS_COLUMN_ID } from "@/services/modules/admissions/campaigns/campaigns-constant";
import {
  canPublishCampaign,
  isCampaignLive,
} from "@/services/modules/admissions/campaigns/campaigns-helper";
import { CAMPAIGN_STATUS_STYLE } from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";

/** What the viewer may do, and the handlers for it; the handlers must be `useCallback`-stable,
 * since the columns are memoized on them. */
export interface CampaignRowActions {
  canUpdate: boolean;
  canPublish: boolean;
  canCreate: boolean;
  onEdit: (record: AdmissionCampaignRecord) => void;
  onPublish: (record: AdmissionCampaignRecord) => void;
  onClose: (record: AdmissionCampaignRecord) => void;
  onClone: (record: AdmissionCampaignRecord) => void;
}

/** One icon button of a row; its label names the row, so a screen-reader user tabbing down the
 * table hears which campaign it acts on. */
function RowButton({
  label,
  icon: Icon,
  onClick,
}: {
  label: string;
  icon: LucideIcon;
  onClick: () => void;
}) {
  return (
    <Button
      variant="primary"
      appearance="light"
      mode="icon"
      shape="circle"
      size="sm"
      aria-label={label}
      title={label}
      onClick={onClick}
    >
      <Icon className="size-4" aria-hidden="true" />
    </Button>
  );
}

/**
 * The campaigns table's columns; the sortable ids are `CAMPAIGNS_SORT_FIELD`'s keys. Edit,
 * Publish and Close show only on a draft or open campaign (the API refuses a closed one), and
 * Publish only while it is off the website; Clone works from any status.
 */
export function useCampaignColumns(
  actions: CampaignRowActions,
  sessionName: (id: string) => string | undefined,
): ColumnDef<AdmissionCampaignRecord>[] {
  const t = useTranslations("admissions.campaigns");
  const locale = useLocale();
  const { canUpdate, canPublish, canCreate, onEdit, onPublish, onClose, onClone } = actions;

  return useMemo<ColumnDef<AdmissionCampaignRecord>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("columns.name")} />,
        cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
        meta: { headerTitle: t("columns.name"), skeleton: <Skeleton className="h-4 w-40" /> },
      },
      {
        id: "session",
        enableSorting: false,
        header: () => t("columns.session"),
        cell: ({ row }) => sessionName(row.original.academic_session_id) ?? EMPTY_VALUE,
        meta: { headerTitle: t("columns.session"), skeleton: <Skeleton className="h-4 w-20" /> },
      },
      {
        id: "start_date",
        accessorKey: "start_date",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("columns.dates")} />,
        cell: ({ row }) =>
          t("dateRange", {
            start: formatDate(row.original.start_date, locale),
            end: formatDate(row.original.end_date, locale),
          }),
        meta: { headerTitle: t("columns.dates"), skeleton: <Skeleton className="h-4 w-48" /> },
      },
      {
        id: "seats",
        enableSorting: false,
        header: () => t("columns.seats"),
        cell: ({ row }) => {
          const { seats_filled: filled, seats_target: target } = row.original;
          return (
            <span className="tabular-nums">
              {target == null
                ? t("seatsNoTarget", { filled: filled.toLocaleString(locale) })
                : t("seatsOfTarget", {
                    filled: filled.toLocaleString(locale),
                    target: target.toLocaleString(locale),
                  })}
            </span>
          );
        },
        meta: { headerTitle: t("columns.seats"), skeleton: <Skeleton className="h-4 w-16" /> },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.status")} />
        ),
        cell: ({ row }) => (
          <div className="flex flex-wrap items-center gap-1.5">
            <AdmissionsStatusBadge status={row.original.status} style={CAMPAIGN_STATUS_STYLE} />
            {row.original.is_published_on_website && (
              <Badge variant="info" appearance="light">
                {t("onWebsite")}
              </Badge>
            )}
          </div>
        ),
        meta: {
          headerTitle: t("columns.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: CAMPAIGNS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          const live = isCampaignLive(record);
          const name = record.name;
          return (
            <div className="flex items-center gap-1">
              {canUpdate && live && (
                <RowButton
                  label={t("actions.editRow", { name })}
                  icon={Pencil}
                  onClick={() => {
                    onEdit(record);
                  }}
                />
              )}
              {canPublish && canPublishCampaign(record) && (
                <RowButton
                  label={t("actions.publishRow", { name })}
                  icon={Globe}
                  onClick={() => {
                    onPublish(record);
                  }}
                />
              )}
              {canUpdate && live && (
                <RowButton
                  label={t("actions.closeRow", { name })}
                  icon={Ban}
                  onClick={() => {
                    onClose(record);
                  }}
                />
              )}
              {canCreate && (
                <RowButton
                  label={t("actions.cloneRow", { name })}
                  icon={Copy}
                  onClick={() => {
                    onClone(record);
                  }}
                />
              )}
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-24" /> },
      },
    ],
    [t, locale, sessionName, canUpdate, canPublish, canCreate, onEdit, onPublish, onClose, onClone],
  );
}
