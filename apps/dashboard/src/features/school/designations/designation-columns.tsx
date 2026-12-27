"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { StructureStatusBadge } from "@/features/school/shared/structure-status";
import { EMPTY_VALUE } from "@/lib/constants";
import type { DesignationRecord } from "@/services";
import { STRUCTURE_ACTIONS_COLUMN_ID } from "@/services/modules/school-organization/school-organization-constant";

/** The designations table's columns; sortable ids are the keys of `DESIGNATION_SORT_FIELD`. */
export function useDesignationColumns(
  canEdit: boolean,
  canRemove: boolean,
  onEdit: (record: DesignationRecord) => void,
  onRemove: (record: DesignationRecord) => void,
): ColumnDef<DesignationRecord>[] {
  const t = useTranslations("school");

  return useMemo<ColumnDef<DesignationRecord>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.name")} />,
        meta: { headerTitle: t("fields.name"), skeleton: <Skeleton className="h-4 w-28" /> },
      },
      {
        id: "code",
        accessorKey: "code",
        header: ({ column }) => <DataGridColumnHeader column={column} title={t("fields.code")} />,
        cell: ({ row }) => row.original.code ?? EMPTY_VALUE,
        meta: { headerTitle: t("fields.code"), skeleton: <Skeleton className="h-4 w-12" /> },
      },
      {
        id: "level",
        accessorKey: "level",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("designations.fields.level")} />
        ),
        cell: ({ row }) => row.original.level ?? EMPTY_VALUE,
        meta: {
          headerTitle: t("designations.fields.level"),
          skeleton: <Skeleton className="h-4 w-8" />,
        },
      },
      {
        id: "description",
        enableSorting: false,
        header: () => t("designations.fields.description"),
        cell: ({ row }) => row.original.description || EMPTY_VALUE,
        meta: {
          headerTitle: t("designations.fields.description"),
          skeleton: <Skeleton className="h-4 w-40" />,
        },
      },
      {
        id: "status",
        enableSorting: false,
        header: () => t("fields.status"),
        cell: ({ row }) => <StructureStatusBadge isActive={row.original.is_active} />,
        meta: {
          headerTitle: t("fields.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      {
        id: STRUCTURE_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          return (
            <RowEditRemoveActions
              editLabel={canEdit ? t("actions.editRow", { name: record.name }) : undefined}
              onEdit={() => {
                onEdit(record);
              }}
              removeLabel={canRemove ? t("actions.removeRow", { name: record.name }) : undefined}
              onRemove={() => {
                onRemove(record);
              }}
            />
          );
        },
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, canEdit, canRemove, onEdit, onRemove],
  );
}
