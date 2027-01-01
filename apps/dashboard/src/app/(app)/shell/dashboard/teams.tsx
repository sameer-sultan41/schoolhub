"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { Search, Users, X } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import {
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
} from "@tanstack/react-table";
import { useLocale, useTranslations } from "next-intl";

import {
  Button,
  Card,
  CardFooter,
  CardHeader,
  CardTable,
  CardTitle,
  CardToolbar,
  DATA_GRID_CARD_CLASSNAME,
  DataGrid,
  DataGridColumnHeader,
  DataGridPagination,
  DataGridTable,
  DataGridTableRowSelect,
  DataGridTableRowSelectAll,
  EmptyState,
  Input,
  ScrollArea,
  ScrollBar,
  Skeleton,
} from "@schoolhub/ui";

import { Services } from "@/services";
import { Paths } from "@/config/paths";
import { useDataGridLabels } from "@/app/(app)/shell/data-grid-labels";
import { QueryErrorMessage } from "@/app/(app)/shell/dashboard/query-error-message";

/**
 * Repurposed from the vendor Metronic template's teams.tsx (originally seven
 * hardcoded corporate "teams" with a star rating) into a real staff directory.
 * "Rating" and "Members" (avatar groups) had no staff-record equivalent and are
 * dropped rather than faked.
 */
interface StaffRow {
  id: string;
  name: string;
  role: string;
  updatedAt: string;
}

function formatDate(value: string, locale: string): string {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString(locale, { day: "2-digit", month: "short", year: "numeric" });
}

export function Teams() {
  const t = useTranslations("dashboard.staffTable");
  const locale = useLocale();
  const gridLabels = useDataGridLabels();
  const [pagination, setPagination] = useState<PaginationState>({ pageIndex: 0, pageSize: 5 });
  const [sorting, setSorting] = useState<SortingState>([{ id: "updatedAt", desc: true }]);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [searchQuery, setSearchQuery] = useState("");

  const { data, isPending, isError, error } = useQuery({
    queryKey: ["dashboard", "staff-directory"],
    queryFn: () => Services.staff.fetchStaffDirectory(),
  });

  const rows = useMemo<StaffRow[]>(
    () =>
      (data ?? []).map((staff) => ({
        id: staff.id,
        name: `${staff.first_name} ${staff.last_name}`,
        role:
          staff.designation_name ??
          (staff.staff_type === "teaching" ? t("teaching") : t("nonTeaching")),
        updatedAt: staff.updated_at,
      })),
    [data, t],
  );

  const filteredData = useMemo(() => {
    if (!searchQuery) return rows;
    const query = searchQuery.toLowerCase();
    return rows.filter(
      (row) => row.name.toLowerCase().includes(query) || row.role.toLowerCase().includes(query),
    );
  }, [rows, searchQuery]);

  const columns = useMemo<ColumnDef<StaffRow>[]>(
    () => [
      {
        accessorKey: "id",
        header: () => <DataGridTableRowSelectAll label={t("selectAll")} />,
        cell: ({ row }) => (
          <DataGridTableRowSelect row={row} label={t("selectRow", { name: row.original.name })} />
        ),
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
        size: 48,
      },
      {
        id: "name",
        accessorFn: (row) => row.name,
        header: ({ column }) => <DataGridColumnHeader title={t("title")} column={column} />,
        cell: ({ row }) => (
          <div className="flex flex-col gap-2">
            <span className="text-mono text-sm leading-none font-medium hover:text-primary">
              {row.original.name}
            </span>
            <span className="text-sm leading-3 font-normal text-secondary-foreground">
              {row.original.role}
            </span>
          </div>
        ),
        enableSorting: true,
        size: 280,
        meta: {
          skeleton: (
            <div className="flex flex-col gap-2">
              <Skeleton className="h-4 w-[125px]" />
              <Skeleton className="h-2.5 w-[90px]" />
            </div>
          ),
        },
      },
      {
        id: "updatedAt",
        accessorFn: (row) => row.updatedAt,
        header: ({ column }) => <DataGridColumnHeader title={t("lastModified")} column={column} />,
        cell: ({ row }) => formatDate(row.original.updatedAt, locale),
        enableSorting: true,
        size: 135,
        meta: { skeleton: <Skeleton className="h-5 w-[70px]" /> },
      },
    ],
    [t, locale],
  );

  const table = useReactTable({
    columns,
    data: filteredData,
    pageCount: Math.ceil((filteredData.length || 0) / pagination.pageSize),
    getRowId: (row) => row.id,
    state: { pagination, sorting, rowSelection },
    columnResizeMode: "onChange",
    onPaginationChange: setPagination,
    onSortingChange: setSorting,
    enableRowSelection: true,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
  });

  if (isError) {
    return (
      <Card>
        <CardHeader className="py-3.5">
          <CardTitle>{t("title")}</CardTitle>
        </CardHeader>
        <QueryErrorMessage error={error} />
      </Card>
    );
  }

  return (
    <DataGrid
      table={table}
      recordCount={filteredData.length || 0}
      isLoading={isPending}
      tableLayout={{
        columnsPinnable: true,
        columnsMovable: true,
        columnsVisibility: true,
        cellBorder: true,
      }}
      labels={gridLabels}
      emptyState={
        <EmptyState icon={Users} title={t("emptyTitle")} description={t("emptyDescription")} />
      }
    >
      <Card className={DATA_GRID_CARD_CLASSNAME}>
        <CardHeader className="py-3.5">
          <CardTitle>{t("title")}</CardTitle>
          <CardToolbar className="flex items-center gap-3">
            <Link href={Paths.STAFF} className="text-sm font-medium text-primary hover:underline">
              {t("viewAll")}
            </Link>
            <div className="relative">
              <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
              <Input
                aria-label={t("search")}
                placeholder={t("searchPlaceholder")}
                value={searchQuery}
                onChange={(e) => {
                  setSearchQuery(e.target.value);
                }}
                className="w-40 ps-9"
              />
              {searchQuery.length > 0 && (
                <Button
                  mode="icon"
                  variant="ghost"
                  aria-label={t("clearSearch")}
                  className="absolute end-1.5 top-1/2 h-6 w-6 -translate-y-1/2"
                  onClick={() => {
                    setSearchQuery("");
                  }}
                >
                  <X />
                </Button>
              )}
            </div>
          </CardToolbar>
        </CardHeader>
        <CardTable>
          <ScrollArea>
            <DataGridTable />
            <ScrollBar orientation="horizontal" />
          </ScrollArea>
        </CardTable>
        {/* DataGridPagination already draws the top border. */}
        <CardFooter className="border-t-0">
          <DataGridPagination />
        </CardFooter>
      </Card>
    </DataGrid>
  );
}
