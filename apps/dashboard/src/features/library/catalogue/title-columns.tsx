"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Button, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";

import { RowEditRemoveActions } from "@/components/row-edit-remove-actions";
import { BookCover } from "@/features/library/shared/book-cover";
import { CategoryName } from "@/features/library/shared/category-name";
import { EMPTY_VALUE } from "@/lib/constants";
import type { BookTitleRecord } from "@/services";
import { TITLES_ACTIONS_COLUMN_ID } from "@/services/modules/library/titles/titles-constant";
import { AvailabilityBadge } from "./availability-badge";

export interface TitleColumnsOptions {
  /** Category id -> its full path. */
  categoryPaths: ReadonlyMap<string, string>;
  /** True while the categories are being read. */
  categoriesPending: boolean;
  canUpdate: boolean;
  canDelete: boolean;
  onOpen: (record: BookTitleRecord) => void;
  onEdit: (record: BookTitleRecord) => void;
  onDelete: (record: BookTitleRecord) => void;
}

/** The directory's columns; sortable ids are the keys of `TITLES_SORT_FIELD`. Titles and authors
 * sit in `<bdi>`, so Urdu and English names each read in their own direction in either layout.
 * Memoized on its inputs, so callers pass stable handlers. */
export function useTitleColumns({
  categoryPaths,
  categoriesPending,
  canUpdate,
  canDelete,
  onOpen,
  onEdit,
  onDelete,
}: TitleColumnsOptions): ColumnDef<BookTitleRecord>[] {
  const t = useTranslations("library");

  return useMemo<ColumnDef<BookTitleRecord>[]>(
    () => [
      {
        id: "title",
        accessorKey: "title",
        enableHiding: false,
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("catalogue.columns.title")} />
        ),
        cell: ({ row }) => {
          const record = row.original;
          return (
            <div className="flex min-w-48 items-center gap-3">
              <BookCover url={record.cover_url} />
              <div className="min-w-0">
                <Button
                  mode="link"
                  className="max-w-xs text-start font-medium break-words whitespace-normal"
                  onClick={() => {
                    onOpen(record);
                  }}
                >
                  <bdi>{record.title}</bdi>
                </Button>
                {record.subtitle && (
                  <p className="max-w-xs text-xs break-words text-muted-foreground">
                    <bdi>{record.subtitle}</bdi>
                  </p>
                )}
              </div>
            </div>
          );
        },
        meta: {
          headerTitle: t("catalogue.columns.title"),
          skeleton: <Skeleton className="h-12 w-48" />,
        },
      },
      {
        id: "authors",
        accessorKey: "authors",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("catalogue.columns.authors")} />
        ),
        cell: ({ row }) => (
          <span className="block max-w-xs break-words">
            <bdi>{row.original.authors}</bdi>
          </span>
        ),
        meta: {
          headerTitle: t("catalogue.columns.authors"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "category",
        enableSorting: false,
        header: () => t("catalogue.columns.category"),
        cell: ({ row }) => (
          <CategoryName
            id={row.original.book_category_id}
            paths={categoryPaths}
            isPending={categoriesPending}
          />
        ),
        meta: {
          headerTitle: t("catalogue.columns.category"),
          skeleton: <Skeleton className="h-4 w-24" />,
        },
      },
      {
        id: "isbn",
        enableSorting: false,
        header: () => t("catalogue.columns.isbn"),
        cell: ({ row }) =>
          row.original.isbn ? <span dir="ltr">{row.original.isbn}</span> : EMPTY_VALUE,
        meta: {
          headerTitle: t("catalogue.columns.isbn"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "publication_year",
        accessorKey: "publication_year",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("catalogue.columns.year")} />
        ),
        cell: ({ row }) => row.original.publication_year ?? EMPTY_VALUE,
        meta: {
          headerTitle: t("catalogue.columns.year"),
          skeleton: <Skeleton className="h-4 w-10" />,
        },
      },
      {
        id: "available_copies",
        accessorKey: "available_copies",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("catalogue.columns.availability")} />
        ),
        cell: ({ row }) => (
          <AvailabilityBadge
            available={row.original.available_copies}
            total={row.original.total_copies}
          />
        ),
        meta: {
          headerTitle: t("catalogue.columns.availability"),
          skeleton: <Skeleton className="h-5 w-24 rounded-full" />,
        },
      },
      {
        id: TITLES_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          return (
            <RowEditRemoveActions
              editLabel={canUpdate ? t("actions.editRow", { name: record.title }) : undefined}
              onEdit={() => {
                onEdit(record);
              }}
              removeLabel={canDelete ? t("actions.deleteRow", { name: record.title }) : undefined}
              onRemove={() => {
                onDelete(record);
              }}
            />
          );
        },
        meta: { skeleton: <Skeleton className="size-7 rounded-full" /> },
      },
    ],
    [t, categoryPaths, categoriesPending, canUpdate, canDelete, onOpen, onEdit, onDelete],
  );
}
