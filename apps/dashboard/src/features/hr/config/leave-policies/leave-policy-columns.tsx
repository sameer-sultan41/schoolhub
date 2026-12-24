"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { formatDate } from "@/lib/helpers";
import type { LeavePolicyRecord } from "@/services";
import { LEAVE_POLICIES_ACTIONS_COLUMN_ID } from "@/services/modules/leave-policies/leave-policies-constant";
import { ActiveBadge } from "@/features/hr/config/shared/active-badge";

/** The policies table's columns; sortable ids are the keys of `LEAVE_POLICIES_SORT_FIELD`. */
export function useLeavePolicyColumns(
  canEdit: boolean,
  onEdit: (record: LeavePolicyRecord) => void,
): ColumnDef<LeavePolicyRecord>[] {
  const t = useTranslations("hr");
  const locale = useLocale();

  return useMemo<ColumnDef<LeavePolicyRecord>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("leavePolicies.fields.name")} />
        ),
        meta: {
          headerTitle: t("leavePolicies.fields.name"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "leaveType",
        accessorKey: "leave_type_name",
        enableSorting: false,
        header: () => t("config.leaveType"),
        meta: { headerTitle: t("config.leaveType"), skeleton: <Skeleton className="h-4 w-20" /> },
      },
      {
        id: "quota",
        enableSorting: false,
        header: () => t("leavePolicies.fields.annualQuotaDays"),
        cell: ({ row }) =>
          t("leavePolicies.quota", {
            days: row.original.annual_quota_days,
            frequency: t(`leavePolicies.accrual.${row.original.accrual_frequency ?? "annual"}`),
          }),
        meta: {
          headerTitle: t("leavePolicies.fields.annualQuotaDays"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "effectiveFrom",
        accessorKey: "effective_from",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("leavePolicies.fields.effective")} />
        ),
        cell: ({ row }) => {
          const from = formatDate(row.original.effective_from, locale);
          const to = row.original.effective_to;
          return to
            ? t("leavePolicies.effectiveRange", { from, to: formatDate(to, locale) })
            : t("leavePolicies.effectiveOpen", { from });
        },
        meta: {
          headerTitle: t("leavePolicies.fields.effective"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "chain",
        enableSorting: false,
        header: () => t("leavePolicies.fields.chain"),
        cell: ({ row }) =>
          row.original.approval_chain
            ? t("leavePolicies.chainSteps", { count: row.original.approval_chain.length })
            : t("leavePolicies.chainDefault"),
        meta: {
          headerTitle: t("leavePolicies.fields.chain"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("config.status"),
        cell: ({ row }) => <ActiveBadge isActive={row.original.is_active} />,
        meta: {
          headerTitle: t("config.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: LEAVE_POLICIES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <RowEditRemoveActions
            editLabel={canEdit ? t("config.editRow", { name: row.original.name }) : undefined}
            onEdit={() => {
              onEdit(row.original);
            }}
          />
        ),
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, locale, canEdit, onEdit],
  );
}
