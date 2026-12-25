"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { CategoryName } from "@/features/library/shared/category-name";
import { EMPTY_VALUE } from "@/lib/constants";
import type { BookCategoryRecord } from "@/services";
import { CATEGORIES_ACTIONS_COLUMN_ID } from "@/services/modules/library/categories/categories-constant";

export interface CategoryColumnsOptions {
  /** Category id -> its full path. */
  paths: ReadonlyMap<string, string>;
  /** True while the paths are being read. */
  pathsPending: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onEdit: (record: BookCategoryRecord) => void;
  onDelete: (record: BookCategoryRecord) => void;
}

/** The categories table's columns; sortable ids are the keys of `CATEGORIES_SORT_FIELD`. Memoized
 * on its inputs, so callers pass stable handlers. */
export function useCategoryColumns({
  paths,
  pathsPending,
  canUpdate,
  canDelete,
  onEdit,
  onDelete,
}: CategoryColumnsOptions): ColumnDef<BookCategoryRecord>[] {
  const t = useTranslations("library");

  return useMemo<ColumnDef<BookCategoryRecord>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        enableHiding: false,
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("categories.columns.name")} />
        ),
        cell: ({ row }) => <bdi className="font-medium">{row.original.name}</bdi>,
        meta: {
          headerTitle: t("categories.columns.name"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "parent",
        enableSorting: false,
        header: () => t("categories.columns.parent"),
        cell: ({ row }) => (
          <CategoryName id={row.original.parent_id} paths={paths} isPending={pathsPending} />
        ),
        meta: {
          headerTitle: t("categories.columns.parent"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "description",
        enableSorting: false,
        header: () => t("categories.columns.description"),
        cell: ({ row }) => (
          <span dir="auto" className="line-clamp-2 max-w-sm break-words">
            {row.original.description || EMPTY_VALUE}
          </span>
        ),
        meta: {
          headerTitle: t("categories.columns.description"),
          skeleton: <Skeleton className="h-4 w-48" />,
        },
      },
      {
        id: CATEGORIES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          return (
            <RowEditRemoveActions
              editLabel={canUpdate ? t("actions.editRow", { name: record.name }) : undefined}
              onEdit={() => {
                onEdit(record);
              }}
              removeLabel={canDelete ? t("actions.deleteRow", { name: record.name }) : undefined}
              onRemove={() => {
                onDelete(record);
              }}
            />
          );
        },
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, paths, pathsPending, canUpdate, canDelete, onEdit, onDelete],
  );
}
