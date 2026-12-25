"use client";

import { useMemo, type ReactNode } from "react";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";
import {
  Badge,
  createSelectColumn,
  DataGridColumnHeader,
  DataGridTableRowSelect,
  Skeleton,
} from "@schoolhub/ui";
import { Pencil, UserPlus } from "lucide-react";

import { Paths } from "@/config/paths";
import { RowIconButton } from "@/features/admissions/row-icon-button";
import { ASSET_CONDITION_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatDate } from "@/lib/helpers";
import type { AssetRecord } from "@/services";
import { ASSETS_ACTIONS_COLUMN_ID } from "@/services/modules/inventory/assets/assets-constant";
import { isActionAllowed, needsDetails } from "@/services/modules/inventory/assets/assets-helper";
import { AssetStatusBadge } from "./asset-status-badge";
import { useCampusLookup, useCategoryLookup } from "./use-asset-lookups";

export interface AssetColumnOptions {
  canUpdate: boolean;
  canAssign: boolean;
  /** `useCallback`-stable, as the columns are memoized on them. */
  onEdit: (record: AssetRecord) => void;
  onAssign: (record: AssetRecord) => void;
}

/** Its own component, so the list arriving re-renders the cell and not the columns: a new `cell`
 * function would remount every row's controls. */
function CategoryName({ id }: { id: string | null | undefined }) {
  return useCategoryLookup().nameOf(id);
}

/** A component for the same reason as `CategoryName`. */
function CampusName({ id }: { id: string | null | undefined }) {
  return useCampusLookup().nameOf(id);
}

/** The register's columns; the sortable ids are `ASSETS_SORT_FIELD`'s keys. */
export function useAssetColumns({
  canUpdate,
  canAssign,
  onEdit,
  onAssign,
}: AssetColumnOptions): ColumnDef<AssetRecord>[] {
  const t = useTranslations("inventory");
  const locale = useLocale();

  return useMemo<ColumnDef<AssetRecord>[]>(() => {
    const text = (
      id: string,
      title: string,
      value: (record: AssetRecord) => ReactNode,
      isSortable = false,
    ): ColumnDef<AssetRecord> => ({
      id,
      ...(isSortable ? { accessorKey: id } : { enableSorting: false }),
      header: ({ column }) =>
        isSortable ? <DataGridColumnHeader column={column} title={title} /> : title,
      cell: ({ row }) => value(row.original),
      meta: { headerTitle: title, skeleton: <Skeleton className="h-4 w-24" /> },
    });
    const date = (value: string | null | undefined) =>
      value ? formatDate(value, locale) : EMPTY_VALUE;

    return [
      {
        ...createSelectColumn<AssetRecord>({
          selectAll: t("assets.selection.selectAll"),
          selectRow: t("assets.selection.select"),
        }),
        cell: ({ row }) => (
          <DataGridTableRowSelect
            row={row}
            label={t("assets.selection.selectRow", { tag: row.original.asset_tag ?? "" })}
          />
        ),
      },
      {
        id: "asset_tag",
        accessorKey: "asset_tag",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("assets.columns.tag")} />
        ),
        cell: ({ row }) => (
          <Link
            href={Paths.INVENTORY_ASSET(row.original.id)}
            className="font-medium text-primary hover:underline"
          >
            <bdi>{row.original.asset_tag}</bdi>
          </Link>
        ),
        meta: {
          headerTitle: t("assets.columns.tag"),
          skeleton: <Skeleton className="h-4 w-28" />,
        },
      },
      {
        id: "name",
        accessorKey: "name",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("assets.columns.name")} />
        ),
        cell: ({ row }) => (
          <div className="space-y-1">
            <p>{row.original.name}</p>
            {needsDetails(row.original) && (
              <Badge variant="warning" appearance="light" size="sm">
                {t("assets.serialMissing")}
              </Badge>
            )}
          </div>
        ),
        meta: {
          headerTitle: t("assets.columns.name"),
          skeleton: <Skeleton className="h-4 w-40" />,
        },
      },
      {
        id: "status",
        accessorKey: "status",
        header: ({ column }) => (
          <DataGridColumnHeader column={column} title={t("assets.columns.status")} />
        ),
        cell: ({ row }) => <AssetStatusBadge status={row.original.status} />,
        meta: {
          headerTitle: t("assets.columns.status"),
          skeleton: <Skeleton className="h-5 w-20 rounded-full" />,
        },
      },
      text("holder", t("assets.columns.holder"), (record) => record.holder_name || EMPTY_VALUE),
      text("category", t("assets.columns.category"), (record) => (
        <CategoryName id={record.asset_category_id} />
      )),
      text("campus", t("assets.columns.campus"), (record) => <CampusName id={record.campus_id} />),
      text("condition", t("assets.columns.condition"), (record) =>
        enumLabel(t, ASSET_CONDITION_LABEL_KEY, record.condition ?? "good"),
      ),
      text(
        "purchase_date",
        t("assets.columns.purchaseDate"),
        (record) => date(record.purchase_date),
        true,
      ),
      text(
        "warranty_expiry",
        t("assets.columns.warrantyExpiry"),
        (record) => date(record.warranty_expiry),
        true,
      ),
      {
        id: ASSETS_ACTIONS_COLUMN_ID,
        header: "",
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => {
          const record = row.original;
          const tag = record.asset_tag ?? "";
          return (
            <div className="flex items-center gap-1">
              {canUpdate && (
                <RowIconButton
                  label={t("assets.actions.editRow", { tag })}
                  icon={Pencil}
                  onClick={() => {
                    onEdit(record);
                  }}
                />
              )}
              {canAssign && isActionAllowed("assign", record.status) && (
                <RowIconButton
                  label={t("assets.actions.assignRow", { tag })}
                  icon={UserPlus}
                  onClick={() => {
                    onAssign(record);
                  }}
                />
              )}
            </div>
          );
        },
        meta: { skeleton: <Skeleton className="h-7 w-16" /> },
      },
    ];
  }, [t, locale, canUpdate, canAssign, onEdit, onAssign]);
}
