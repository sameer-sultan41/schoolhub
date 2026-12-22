"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";
import { FileText, ListChecks } from "lucide-react";

import { LEAD_STAGE_STYLE } from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { RowIconButton } from "@/features/admissions/row-icon-button";
import { formatDateTime } from "@/lib/helpers";
import type { LeadRecord } from "@/services";
import {
  LEAD_COLUMN_IDS,
  LEADS_ACTIONS_COLUMN_ID,
} from "@/services/modules/admissions/leads/leads-constant";
import {
  isFollowUpOnlyLead,
  isLeadConvertible,
  isLeadStageEditable,
} from "@/services/modules/admissions/leads/leads-helper";

/** What the viewer may do, and the handlers for it; the handlers must be `useCallback`-stable,
 * since the columns are memoized on them. */
export interface LeadRowActions {
  canUpdate: boolean;
  canConvert: boolean;
  onStage: (record: LeadRecord) => void;
  onConvert: (record: LeadRecord) => void;
}

/**
 * The leads table's columns; the sortable ids are `LEADS_SORT_FIELD`'s keys. A follow-up the API
 * marks due reads in the destructive token with an "Overdue" badge. The stage action shows on
 * every lead but a converted one (on `application_started` it edits the follow-up only); Convert
 * only on a new, contacted or engaged lead.
 */
export function useLeadColumns(actions: LeadRowActions): ColumnDef<LeadRecord>[] {
  const t = useTranslations("admissions.leads");
  const locale = useLocale();
  const { canUpdate, canConvert, onStage, onConvert } = actions;

  return useMemo<ColumnDef<LeadRecord>[]>(
    () => [
      {
        id: LEAD_COLUMN_IDS.student,
        accessorKey: "student_name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.student")} />
        ),
        cell: ({ row }) => (
          <span className="font-medium text-foreground">{row.original.student_name}</span>
        ),
        meta: { headerTitle: t("columns.student"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: LEAD_COLUMN_IDS.guardian,
        enableSorting: false,
        header: () => t("columns.guardian"),
        cell: ({ row }) => row.original.guardian_name,
        meta: { headerTitle: t("columns.guardian"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: LEAD_COLUMN_IDS.phone,
        enableSorting: false,
        header: () => t("columns.phone"),
        cell: ({ row }) => (
          <span className="tabular-nums" dir="ltr">
            {row.original.phone}
          </span>
        ),
        meta: { headerTitle: t("columns.phone"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: LEAD_COLUMN_IDS.stage,
        accessorKey: "stage",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("columns.stage")} />,
        cell: ({ row }) => (
          <AdmissionsStatusBadge status={row.original.stage ?? "new"} style={LEAD_STAGE_STYLE} />
        ),
        meta: {
          headerTitle: t("columns.stage"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: LEAD_COLUMN_IDS.followUp,
        accessorKey: "next_follow_up_at",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.followUp")} />
        ),
        cell: ({ row }) => {
          const value = row.original.next_follow_up_at;
          if (!value) return <span className="text-muted-foreground">{t("noFollowUp")}</span>;
          const overdue = row.original.is_follow_up_due;
          return (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className={overdue ? "font-medium text-destructive" : undefined}>
                {formatDateTime(value, locale)}
              </span>
              {overdue && (
                <Badge variant="destructive" appearance="light">
                  {t("overdue")}
                </Badge>
              )}
            </div>
          );
        },
        meta: { headerTitle: t("columns.followUp"), skeleton: <Skeleton className="h-4 w-36" /> },
      },
      {
        id: LEADS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          if (!isLeadStageEditable(record)) return null;
          const name = record.student_name;
          return (
            <div className="flex items-center gap-1">
              {canUpdate && (
                <RowIconButton
                  label={t(
                    isFollowUpOnlyLead(record) ? "actions.followUpRow" : "actions.stageRow",
                    { name },
                  )}
                  icon={ListChecks}
                  onClick={() => {
                    onStage(record);
                  }}
                />
              )}
              {canConvert && isLeadConvertible(record) && (
                <RowIconButton
                  label={t("actions.convertRow", { name })}
                  icon={FileText}
                  onClick={() => {
                    onConvert(record);
                  }}
                />
              )}
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-16" /> },
      },
    ],
    [t, locale, canUpdate, canConvert, onStage, onConvert],
  );
}
