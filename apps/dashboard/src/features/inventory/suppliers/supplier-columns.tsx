"use client";

import { useMemo } from "react";
import { useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import { Badge, DataGridColumnHeader, Skeleton } from "@schoolhub/ui";
import { Ban, Pencil, RotateCcw } from "lucide-react";

import { EMPTY_VALUE } from "@/lib/constants";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { SupplierRecord } from "@/services";
import { SUPPLIERS_ACTIONS_COLUMN_ID } from "@/services/modules/inventory/suppliers/suppliers-constant";
import { RowIconButton } from "@/features/admissions/row-icon-button";
import {
  SUPPLIER_STATUS_LABEL_KEY,
  SUPPLIER_STATUS_VARIANT,
  SUPPLIER_TAG_LABEL_KEY,
} from "@/features/inventory/inventory-labels";

/** The row handlers; `useCallback`-stable, since the columns are memoized on them. */
export interface SupplierRowActions {
  onEdit: (record: SupplierRecord) => void;
  onToggleStatus: (record: SupplierRecord) => void;
}

/** The suppliers table's columns; the sortable ids are `SUPPLIERS_SORT_FIELD`'s keys. */
export function useSupplierColumns({
  onEdit,
  onToggleStatus,
}: SupplierRowActions): ColumnDef<SupplierRecord>[] {
  const t = useTranslations("inventory");

  return useMemo<ColumnDef<SupplierRecord>[]>(
    () => [
      {
        id: "name",
        accessorKey: "name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("suppliers.columns.name")} />
        ),
        cell: ({ row }) => <span className="font-medium text-foreground">{row.original.name}</span>,
        meta: {
          headerTitle: t("suppliers.columns.name"),
          skeleton: <Skeleton className="h-4 w-40" />,
        },
      },
      {
        id: "contact",
        enableSorting: false,
        header: () => t("suppliers.columns.contact"),
        cell: ({ row }) => {
          const { contact_person: person, phone, email } = row.original;
          if (!person && !phone && !email) return EMPTY_VALUE;
          return (
            <div className="space-y-0.5">
              {person && <p>{person}</p>}
              {[phone, email].filter(Boolean).map((value) => (
                <p key={value} className="text-xs text-muted-foreground">
                  <bdi dir="ltr">{value}</bdi>
                </p>
              ))}
            </div>
          );
        },
        meta: {
          headerTitle: t("suppliers.columns.contact"),
          skeleton: <Skeleton className="h-4 w-32" />,
        },
      },
      {
        id: "categories",
        enableSorting: false,
        header: () => t("suppliers.columns.categories"),
        cell: ({ row }) => {
          const tags = row.original.categories ?? [];
          if (tags.length === 0) return EMPTY_VALUE;
          return (
            <div className="flex flex-wrap gap-1.5">
              {tags.map((tag) => (
                <Badge key={tag} variant="secondary" appearance="light">
                  {enumLabel(t, SUPPLIER_TAG_LABEL_KEY, tag)}
                </Badge>
              ))}
            </div>
          );
        },
        meta: {
          headerTitle: t("suppliers.columns.categories"),
          skeleton: <Skeleton className="h-5 w-28" />,
        },
      },
      {
        id: "address",
        enableSorting: false,
        header: () => t("suppliers.columns.address"),
        cell: ({ row }) => (
          <span className="block min-w-48 whitespace-normal">
            {row.original.address || EMPTY_VALUE}
          </span>
        ),
        meta: {
          headerTitle: t("suppliers.columns.address"),
          skeleton: <Skeleton className="h-4 w-40" />,
        },
      },
      {
        id: "tax_no",
        enableSorting: false,
        header: () => t("suppliers.columns.taxNo"),
        cell: ({ row }) => row.original.tax_no || EMPTY_VALUE,
        meta: {
          headerTitle: t("suppliers.columns.taxNo"),
          skeleton: <Skeleton className="h-4 w-20" />,
        },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("suppliers.columns.status")} />
        ),
        cell: ({ row }) => {
          const status = row.original.status ?? "active";
          return (
            <Badge
              variant={enumBadge(SUPPLIER_STATUS_VARIANT, status, "secondary")}
              appearance="light"
            >
              {enumLabel(t, SUPPLIER_STATUS_LABEL_KEY, status)}
            </Badge>
          );
        },
        meta: {
          headerTitle: t("suppliers.columns.status"),
          skeleton: <Skeleton className="h-5 w-16 rounded-full" />,
        },
      },
      {
        id: SUPPLIERS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          const isInactive = record.status === "inactive";
          return (
            <div className="flex items-center gap-1">
              <RowIconButton
                label={t("suppliers.actions.editRow", { name: record.name })}
                icon={Pencil}
                onClick={() => {
                  onEdit(record);
                }}
              />
              <RowIconButton
                label={t(
                  isInactive
                    ? "suppliers.actions.reactivateRow"
                    : "suppliers.actions.deactivateRow",
                  { name: record.name },
                )}
                icon={isInactive ? RotateCcw : Ban}
                onClick={() => {
                  onToggleStatus(record);
                }}
              />
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-16" /> },
      },
    ],
    [t, onEdit, onToggleStatus],
  );
}
