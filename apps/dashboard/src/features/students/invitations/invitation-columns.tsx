"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import {
  createSelectColumn,
  DataGridColumnHeader,
  DataGridTableRowSelect,
  DataGridTableRowSelectAll,
  Skeleton,
} from "@schoolhub/ui";

import type { GuardianInvitationRow } from "@/services";
import { GUARDIAN_INVITATIONS_ACTIONS_COLUMN_ID } from "@/services/modules/guardian-invitations/guardian-invitations-constant";
import { ChildrenCell, InvitationRowAction, InvitationStatusCell } from "./invitation-cells";

export interface InvitationColumnsOptions {
  canEdit: boolean;
  onEdit: (id: string) => void;
  onOpenStudent: (id: string) => void;
}

/** The review list's columns; the sortable id is the key of `GUARDIAN_INVITATIONS_SORT_FIELD`. */
export function useInvitationColumns({
  canEdit,
  onEdit,
  onOpenStudent,
}: InvitationColumnsOptions): ColumnDef<GuardianInvitationRow>[] {
  const t = useTranslations("students.invitations");

  return useMemo<ColumnDef<GuardianInvitationRow>[]>(() => {
    const selectColumn: ColumnDef<GuardianInvitationRow> = {
      ...createSelectColumn<GuardianInvitationRow>({
        selectAll: t("list.selectPage"),
        selectRow: t("list.selectPage"),
        skeleton: <Skeleton className="size-4" />,
      }),
      // No box where nobody on the page can be invited.
      header: ({ table }) =>
        table.getRowModel().rows.some((row) => row.getCanSelect()) ? (
          <DataGridTableRowSelectAll label={t("list.selectPage")} />
        ) : null,
      cell: ({ row }) =>
        row.getCanSelect() ? (
          <DataGridTableRowSelect
            row={row}
            label={t("list.selectRow", {
              name: `${row.original.first_name} ${row.original.last_name}`,
            })}
          />
        ) : null,
    };

    return [
      selectColumn,
      {
        id: "guardian",
        accessorKey: "last_name",
        enableHiding: false,
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("columns.guardian")} />
        ),
        cell: ({ row }) => (
          <span className="font-medium text-foreground">
            {row.original.first_name} {row.original.last_name}
          </span>
        ),
        meta: { headerTitle: t("columns.guardian"), skeleton: <Skeleton className="h-4 w-32" /> },
      },
      {
        id: "email",
        enableSorting: false,
        enableHiding: false,
        header: () => t("columns.email"),
        cell: ({ row }) =>
          row.original.email ? (
            <span dir="ltr" className="break-all">
              {row.original.email}
            </span>
          ) : (
            <span className="text-muted-foreground">{t("list.noEmail")}</span>
          ),
        meta: { headerTitle: t("columns.email"), skeleton: <Skeleton className="h-4 w-40" /> },
      },
      {
        id: "phone",
        enableSorting: false,
        header: () => t("columns.phone"),
        cell: ({ row }) => <span dir="ltr">{row.original.phone}</span>,
        meta: { headerTitle: t("columns.phone"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "children",
        enableSorting: false,
        enableHiding: false,
        header: () => t("columns.children"),
        cell: ({ row }) => <ChildrenCell guardian={row.original} />,
        meta: { headerTitle: t("columns.children"), skeleton: <Skeleton className="h-4 w-40" /> },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("columns.status"),
        cell: ({ row }) => <InvitationStatusCell guardian={row.original} canEdit={canEdit} />,
        meta: { headerTitle: t("columns.status"), skeleton: <Skeleton className="h-5 w-24" /> },
      },
      {
        id: GUARDIAN_INVITATIONS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <InvitationRowAction
            guardian={row.original}
            canEdit={canEdit}
            onEdit={onEdit}
            onOpenStudent={onOpenStudent}
          />
        ),
        meta: { skeleton: <Skeleton className="h-8 w-16" /> },
      },
    ];
  }, [t, canEdit, onEdit, onOpenStudent]);
}
