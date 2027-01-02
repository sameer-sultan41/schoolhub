"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowUpDown, Filter, LogOut, Pencil, Search, Trash2, Users, X } from "lucide-react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { m } from "motion/react";
import {
  getCoreRowModel,
  useReactTable,
  type ColumnDef,
  type Row,
  type RowSelectionState,
} from "@tanstack/react-table";

import {
  Avatar,
  AvatarFallback,
  AvatarImage,
  Badge,
  BadgeDot,
  Button,
  Card,
  CardFooter,
  CardHeader,
  CardHeading,
  CardTable,
  CardTitle,
  CardToolbar,
  Checkbox,
  DATA_GRID_CARD_CLASSNAME,
  DataGrid,
  DataGridColumnHeader,
  DataGridColumnVisibility,
  DataGridPagination,
  DataGridTable,
  DataGridTableRowSelect,
  DataGridTableRowSelectAll,
  EmptyState,
  Input,
  Label,
  Popover,
  PopoverContent,
  PopoverTrigger,
  ScrollArea,
  ScrollBar,
  Skeleton,
  Switch,
} from "@schoolhub/ui";

import type { AuthenticatedUser } from "@schoolhub/types";

import { ApiError, Services } from "@/services";
import { hideableColumnIds, useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { useCurrentUser } from "@/hooks/use-current-user";
import { FILTER_ALL } from "@/lib/constants";
import { formatLastUpdated, getInitials, toOrdering } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { DASHBOARD_DATA_GRID_LABELS } from "@/app/(app)/shell/data-grid-labels";
import {
  DEFAULT_SORTING,
  JOINING_DATE_SORT_ID,
  SORT_FIELD,
  STAFF_DEFAULT_STATUS,
  STAFF_SORTABLE_IDS,
  STAFF_URL_FILTERS,
  STATUS_META,
} from "@/services/modules/staff/staff-constant";
import { statusMeta, toStaffRow } from "@/services/modules/staff/staff-helper";
import type { StaffRow } from "@/services/modules/staff/staff-type";
import { StaffFormDialog } from "./staff-form-dialog";
import { ExitStaffDialog } from "./exit-staff-dialog";
import { DeleteStaffDialog } from "./delete-staff-dialog";
import { StaffDetailSheet } from "./staff-detail-sheet";

/**
 * The `/staff` route's own directory — every staff member, server-paginated/sorted/
 * searched via `Services.staff.fetchStaffPage`. Distinct from the dashboard-home
 * Teams widget, which shows a fixed one-page preview and never changes page/search/sort.
 *
 * Visually ported from Metronic's `network/user-table/team-crew` reference
 * (`components/users.tsx`) per the plan's mapping decisions; the data layer underneath
 * (server pagination/sorting/search, `manualPagination`/`manualSorting`) is unchanged
 * from before this port and stays real — only the vendor's client-side paging/sorting/
 * filtering over 33 hardcoded rows was left behind, never ported.
 *
 * This preview has no i18n wiring yet (see the plan's Global Constraints), so — same as
 * `teams.tsx` — this is the one place with hardcoded English strings.
 */

/** A row's direct Edit, Exit and Delete icon buttons. */
function ActionsCell({
  row,
  canDelete,
  onEdit,
  onExit,
  onDelete,
}: {
  row: Row<StaffRow>;
  canDelete: boolean;
  onEdit: (id: string) => void;
  onExit: (id: string, name: string) => void;
  onDelete: (id: string, name: string) => void;
}) {
  const t = useTranslations("staff");
  const tCommon = useTranslations("common");
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="primary"
        appearance="light"
        mode="icon"
        shape="circle"
        size="sm"
        aria-label={`${tCommon("edit")} ${row.original.name}`}
        onClick={() => {
          onEdit(row.original.id);
        }}
      >
        <Pencil />
      </Button>
      <Button
        variant="destructive"
        appearance="light"
        mode="icon"
        shape="circle"
        size="sm"
        aria-label={`${t("detail.exit")} ${row.original.name}`}
        onClick={() => {
          onExit(row.original.id, row.original.name);
        }}
      >
        <LogOut />
      </Button>
      {canDelete && (
        <Button
          variant="destructive"
          appearance="light"
          mode="icon"
          shape="circle"
          size="sm"
          aria-label={`${tCommon("delete")} ${row.original.name}`}
          onClick={() => {
            onDelete(row.original.id, row.original.name);
          }}
        >
          <Trash2 />
        </Button>
      )}
    </div>
  );
}

/** Nobody deletes the staff record behind the account they are signed in with. */
function canDeleteStaff(viewer: AuthenticatedUser | undefined, row: StaffRow): boolean {
  return hasPermission(viewer, "staff.staff.delete") && row.userId !== viewer?.id;
}

export function StaffDirectoryTable() {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [formDialog, setFormDialog] = useState<
    { mode: "create" } | { mode: "edit"; staffId: string } | null
  >(null);
  const [exitDialog, setExitDialog] = useState<{
    staffIds: string[];
    staffNames: string[];
  } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<{ id: string; name: string } | null>(null);
  const { data: currentUser } = useCurrentUser();
  // The row whose detail sheet is open.
  const [detailRow, setDetailRow] = useState<StaffRow | null>(null);

  // Clears a bulk selection once its "Exit selected" dialog closes (success, cancel, or
  // a partial-failure close) — a selected row that just got exited shouldn't stay
  // "selected" pointing at now-stale rows. `ExitStaffDialog` owns its own success/toast/
  // close behavior and exposes no `onSuccess` of its own, so this reacts to `exitDialog`
  // itself transitioning from non-null to null rather than to a callback. A ref tracks
  // the previous value so this only fires on that genuine transition, not on the initial
  // mount (where `exitDialog` already starts `null`).
  const previousExitDialogRef = useRef(exitDialog);
  useEffect(() => {
    if (previousExitDialogRef.current !== null && exitDialog === null) {
      setRowSelection({});
    }
    previousExitDialogRef.current = exitDialog;
  }, [exitDialog]);

  const columns = useMemo<ColumnDef<StaffRow>[]>(
    () => [
      {
        id: "select",
        header: () => <DataGridTableRowSelectAll label="Select all staff" />,
        cell: ({ row }) => (
          <DataGridTableRowSelect row={row} label={`Select ${row.original.name}`} />
        ),
        enableSorting: false,
        enableHiding: false,
        enableResizing: false,
        size: 51,
      },
      {
        id: "name",
        accessorFn: (row) => row.name,
        header: ({ column }) => <DataGridColumnHeader title="Member" column={column} />,
        // Vendor's Member cell subtitle is the row's email — this repo has no per-staff
        // email field surfaced by `StaffDirectoryRecord`, and the adjacent "Role" column
        // already carries the designation/staff-type fallback text on its own, so
        // repeating it here as a second line would just be the same string shown twice
        // with nothing new in it. A clean single-line avatar + name is the honest
        // option: no fabricated email, no redundant designation repeat.
        cell: ({ row }) => (
          <div className="flex items-center gap-4">
            <Avatar className="size-9 shrink-0 transition-transform duration-200 hover:scale-110">
              {row.original.photoUrl ? <AvatarImage src={row.original.photoUrl} alt="" /> : null}
              <AvatarFallback>{getInitials(row.original.name)}</AvatarFallback>
            </Avatar>
            <span className="text-mono text-sm font-medium">{row.original.name}</span>
          </div>
        ),
        enableSorting: true,
        size: 280,
        meta: {
          skeleton: (
            <div className="flex items-center gap-4">
              <Skeleton className="size-9 rounded-full" />
              <Skeleton className="h-4 w-[125px]" />
            </div>
          ),
        },
      },
      {
        id: "role",
        accessorFn: (row) => row.designation,
        header: ({ column }) => <DataGridColumnHeader title="Role" column={column} />,
        cell: ({ row }) => (
          <span className="font-normal text-foreground">{row.original.designation}</span>
        ),
        enableSorting: true,
        size: 180,
        meta: { skeleton: <Skeleton className="h-4 w-[100px]" /> },
      },
      {
        id: "status",
        accessorFn: (row) => row.status,
        header: ({ column }) => <DataGridColumnHeader title="Status" column={column} />,
        cell: ({ row }) => {
          const meta = statusMeta(row.original.status);
          return (
            <Badge size="lg" variant={meta.variant} appearance="light" shape="circle">
              <BadgeDot />
              {meta.label}
            </Badge>
          );
        },
        enableSorting: true,
        size: 160,
        meta: { skeleton: <Skeleton className="h-6 w-20 rounded-full" /> },
      },
      {
        id: "campus",
        accessorFn: (row) => row.campus,
        header: ({ column }) => <DataGridColumnHeader title="Campus" column={column} />,
        cell: ({ row }) => (
          <span className="font-normal text-foreground">{row.original.campus}</span>
        ),
        enableSorting: true,
        size: 180,
        meta: { skeleton: <Skeleton className="h-4 w-[100px]" /> },
      },
      {
        id: "lastUpdated",
        accessorFn: (row) => row.updatedAt,
        header: ({ column }) => <DataGridColumnHeader title="Last updated" column={column} />,
        cell: ({ row }) => (
          <span className="font-normal text-foreground">
            {formatLastUpdated(row.original.updatedAt)}
          </span>
        ),
        // Not sortable: `updated_at` is not in `StaffViewSet.ordering_fields` (only
        // `created_at` is) — no real `?ordering=` value exists for it, so this stays a
        // plain column rather than a sort control that would silently no-op.
        enableSorting: false,
        size: 160,
        meta: { skeleton: <Skeleton className="h-4 w-[90px]" /> },
      },
      {
        id: "actions",
        header: "",
        cell: ({ row }) => (
          <ActionsCell
            row={row}
            canDelete={canDeleteStaff(currentUser, row.original)}
            onEdit={(id) => {
              setFormDialog({ mode: "edit", staffId: id });
            }}
            onExit={(id, name) => {
              setExitDialog({ staffIds: [id], staffNames: [name] });
            }}
            onDelete={(id, name) => {
              setDeleteTarget({ id, name });
            }}
          />
        ),
        enableSorting: false,
        enableHiding: false,
        // Room for three side-by-side icon buttons.
        size: 120,
      },
    ],
    [currentUser],
  );
  const hideableIds = useMemo(() => hideableColumnIds(columns), [columns]);

  // Search, status, sort, page, page size and hidden columns live in the URL, so a reload
  // keeps the view and a link shares it. Column order and pinning stay local.
  const {
    filters,
    setFilters,
    searchInput,
    setSearchInput,
    search,
    sorting,
    onSortingChange,
    pagination,
    onPaginationChange,
    columnVisibility,
    onColumnVisibilityChange,
    setPageIndex,
  } = useDataGridUrlState({
    filters: STAFF_URL_FILTERS,
    sortableIds: STAFF_SORTABLE_IDS,
    defaultSorting: DEFAULT_SORTING,
    hideableIds,
    trimSearch: true,
  });
  // Defaults to "active" (not "no filter") to match the "Active Users" toggle below
  // defaulting on — the toggle and the Status popover's own "Active" checkbox are the
  // same piece of state, just two different controls for it. "No filter" is `FILTER_ALL`
  // in the URL and `undefined` here, so no `employment_status` is sent.
  const statusFilter = filters.status === FILTER_ALL ? undefined : filters.status;

  const sort = sorting[0];
  const ordering = toOrdering(sorting, SORT_FIELD);
  const page = pagination.pageIndex + 1;
  const pageSize = pagination.pageSize;

  const { data, isPending, isFetching, isError, error, isPlaceholderData } = useQuery({
    queryKey: queryKeys.list("staff", "staff", { page, pageSize, search, ordering, statusFilter }),
    queryFn: () =>
      Services.staff.fetchStaffPage({
        page,
        pageSize,
        search: search || undefined,
        ordering,
        employmentStatus: statusFilter,
      }),
    placeholderData: keepPreviousData,
  });

  const rows = useMemo<StaffRow[]>(() => (data?.items ?? []).map(toStaffRow), [data]);

  // `data.pagination` is the `Pagination` union (`CursorPagination | OffsetPagination`).
  // `total_count` is on both arms (required on offset, optional on cursor), so it needs
  // no narrowing; the page count, which exists only on the offset arm, comes from the hook.
  const pageMeta = data?.pagination;
  const recordCount = pageMeta?.total_count ?? rows.length;

  // Exiting the last remaining row(s) on the current page can shrink the page count below
  // the page the viewer is still on: clamp back rather than showing an empty page, and send
  // a shared link's 404 for a page past the end to page 1.
  const { pageCount, isStalePage } = usePageClamp({
    pageMeta,
    isPlaceholderData,
    error,
    pageIndex: pagination.pageIndex,
    setPageIndex,
  });

  function handleStatusToggle(checked: boolean, value: string) {
    setFilters({ status: checked ? value : FILTER_ALL });
  }

  // The Sort Order popover ("Newest joiners" / "Oldest joiners" -> `joining_date`) and
  // clicking a column header both drive the SAME `sorting` state rather than two
  // independent ones. That is a deliberate choice, not an oversight: `sorting` is what
  // `DataGridColumnHeader` reads to draw each column's active-sort arrow, so if the
  // popover wrote to a separate flag, a preset sort could be active while every column
  // header still looked unsorted (or, worse, a stale header arrow could look active
  // while the popover's preset was actually driving the query) — a visibly
  // inconsistent header. Sharing one state slot makes the two mutually exclusive for
  // free: picking a preset here sets `sorting` to the `joiningDate` sentinel id (which
  // matches no real column, so no header highlights — correct, since no column is
  // "being sorted by" in the preset case), and clicking any real column header calls
  // `onSortingChange` with that column's id, which overwrites the sentinel and silently
  // clears the preset. Selecting the already-active preset again resets `sorting` back
  // to the table's own default (name, ascending), matching the Status popover's
  // "select again to clear" behavior below for a consistent feel across both popovers.
  function handleSortOrderToggle(checked: boolean, desc: boolean) {
    onSortingChange(checked ? [{ id: JOINING_DATE_SORT_ID, desc }] : DEFAULT_SORTING);
  }

  const activeSortOrder =
    sort?.id === JOINING_DATE_SORT_ID ? (sort.desc ? "newest" : "oldest") : undefined;

  const table = useReactTable({
    columns,
    data: rows,
    pageCount,
    getRowId: (row) => row.id,
    state: { pagination, sorting, rowSelection, columnVisibility },
    manualPagination: true,
    manualSorting: true,
    enableRowSelection: true,
    onPaginationChange,
    onSortingChange,
    onColumnVisibilityChange,
    onRowSelectionChange: setRowSelection,
    getCoreRowModel: getCoreRowModel(),
  });

  // Derived from the SAME single iteration over `getSelectedRowModel().rows` — not from
  // `rowSelection`'s own object keys (insertion order, i.e. the order rows were checked)
  // for `selectedIds` and `getSelectedRowModel()` (display/row order) for `selectedNames`
  // separately, which can disagree whenever a user checks rows out of visual sequence
  // (e.g. row 3 then row 1). `ExitStaffDialog`'s failure list zips `staffIds[i]`/
  // `staffNames[i]` together by index, so a mismatched order there would show the wrong
  // name next to a failed id in a partial-bulk-failure. `row.original.id` matches what
  // `getRowId: (row) => row.id` above already establishes.
  const selectedRows = table.getSelectedRowModel().rows;
  const selectedIds = selectedRows.map((row) => row.original.id);
  const selectedNames = selectedRows.map((row) => row.original.name);

  if (isError && !isStalePage) {
    const isForbidden = error instanceof ApiError && error.isPermissionDenied;
    return (
      <Card>
        <CardHeader>
          <CardTitle>Staff</CardTitle>
        </CardHeader>
        <CardTable>
          <p className="p-5 text-sm text-secondary-foreground">
            {isForbidden
              ? "You don't have access to the staff directory. Ask an administrator for the staff module permission."
              : "Couldn't load the staff directory. Try refreshing the page."}
          </p>
        </CardTable>
      </Card>
    );
  }

  return (
    <DataGrid
      table={table}
      recordCount={recordCount}
      isLoading={isPending || isStalePage}
      onRowClick={setDetailRow}
      caption="Staff directory"
      tableLayout={{
        columnsPinnable: true,
        columnsMovable: true,
        columnsVisibility: true,
        cellBorder: true,
      }}
      labels={DASHBOARD_DATA_GRID_LABELS}
      emptyState={
        <EmptyState icon={Users} title="No staff found" description="Try a different search." />
      }
    >
      {/* Fade in once on mount; no key, so filters and paging don't replay it. */}
      <m.div
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.3, ease: "easeOut" }}
      >
        <Card className={DATA_GRID_CARD_CLASSNAME}>
          <CardHeader>
            <CardHeading>
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="relative">
                  <Search className="absolute start-3 top-1/2 size-4 -translate-y-1/2 text-primary" />
                  <Input
                    placeholder="Search staff..."
                    aria-label="Search staff"
                    value={searchInput}
                    onChange={(e) => {
                      setSearchInput(e.target.value);
                    }}
                    className="w-52 ps-9"
                  />
                  {searchInput.length > 0 && (
                    <Button
                      mode="icon"
                      variant="ghost"
                      aria-label="Clear search"
                      className="absolute end-1.5 top-1/2 h-6 w-6 -translate-y-1/2"
                      onClick={() => {
                        setSearchInput("");
                      }}
                    >
                      <X />
                    </Button>
                  )}
                </div>
                {/* Single-select, not the vendor's multi-checkbox: `/staff`'s real
                  `StaffFilterSet.employment_status` is a plain exact-match filter, one
                  value at a time — matching that instead of the vendor's fake
                  in-memory multi-select. Selecting the already-active status clears it. */}
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant={statusFilter ? "outline-primary" : "outline"}>
                      <Filter className="text-primary" />
                      Status
                      {statusFilter && (
                        <Badge size="sm" variant={statusMeta(statusFilter).variant}>
                          {statusMeta(statusFilter).label}
                        </Badge>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-44 p-3" align="start" label="Filter by status">
                    <div className="space-y-3">
                      <div className="text-xs font-medium text-muted-foreground">Filters</div>
                      <div className="space-y-3">
                        {Object.entries(STATUS_META).map(([value, meta]) => (
                          <div key={value} className="flex items-center gap-2.5">
                            <Checkbox
                              id={`status-${value}`}
                              checked={statusFilter === value}
                              onCheckedChange={(checked) => {
                                handleStatusToggle(checked === true, value);
                              }}
                            />
                            <Label htmlFor={`status-${value}`} className="grow font-normal">
                              {meta.label}
                            </Label>
                          </div>
                        ))}
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
                {/* Vendor's "latest/older/oldest" sorts by `new Date(row.id)` on string
                  ids like "1" — Invalid Date, a no-op even in the real vendor demo.
                  Real equivalent: sort by `joining_date`, a confirmed `ordering_fields`
                  entry. See `handleSortOrderToggle` above for how this coexists with
                  column-header sorting. */}
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant={activeSortOrder ? "outline-primary" : "outline"}>
                      <ArrowUpDown className="text-primary" />
                      Sort Order
                      {activeSortOrder && (
                        <Badge size="sm" variant="primary">
                          {activeSortOrder === "newest" ? "Newest joiners" : "Oldest joiners"}
                        </Badge>
                      )}
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-48 p-3" align="start" label="Sort order options">
                    <div className="space-y-3">
                      <div className="text-xs font-medium text-muted-foreground">Sort By</div>
                      <div className="space-y-3">
                        <div className="flex items-center gap-2.5">
                          <Checkbox
                            id="sort-newest-joiners"
                            checked={activeSortOrder === "newest"}
                            onCheckedChange={(checked) => {
                              handleSortOrderToggle(checked === true, true);
                            }}
                          />
                          <Label htmlFor="sort-newest-joiners" className="grow font-normal">
                            Newest joiners
                          </Label>
                        </div>
                        <div className="flex items-center gap-2.5">
                          <Checkbox
                            id="sort-oldest-joiners"
                            checked={activeSortOrder === "oldest"}
                            onCheckedChange={(checked) => {
                              handleSortOrderToggle(checked === true, false);
                            }}
                          />
                          <Label htmlFor="sort-oldest-joiners" className="grow font-normal">
                            Oldest joiners
                          </Label>
                        </div>
                      </div>
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
            </CardHeading>
            <CardToolbar>
              <div className="flex flex-wrap items-center gap-2.5">
                {/* From the vendor's sibling "Team Members" reference (account/members/
                  team-members), not "Team Crew" — same underlying `statusFilter` state
                  as the Status popover above, not a second, competing filter: this is
                  just the common-case shortcut for "employment_status=active", on by
                  default. Turning it off clears the filter (shows every status); the
                  popover still works independently for any other single status. */}
                <Label htmlFor="active-users-toggle" className="text-sm">
                  Active Users
                </Label>
                <Switch
                  id="active-users-toggle"
                  size="sm"
                  checked={statusFilter === STAFF_DEFAULT_STATUS}
                  onCheckedChange={(checked) => {
                    setFilters({ status: checked ? STAFF_DEFAULT_STATUS : FILTER_ALL });
                  }}
                />
              </div>
              {selectedIds.length > 0 && (
                <m.div
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.15 }}
                >
                  <Button
                    variant="destructive"
                    onClick={() => {
                      setExitDialog({ staffIds: selectedIds, staffNames: selectedNames });
                    }}
                  >
                    Exit selected ({selectedIds.length})
                  </Button>
                </m.div>
              )}
              <DataGridColumnVisibility />
            </CardToolbar>
          </CardHeader>
          <CardTable>
            {/* keepPreviousData means a filter/sort/search/page change keeps showing the
              OLD rows while the new page loads (no blank-table flash) — but with zero
              visual feedback, the swap from old rows to new ones is otherwise instant
              and easy to miss. A brief dip in opacity while `isFetching` (not the
              cold-load-only `isPending` the skeleton rows below key off) makes that real
              state change legible without a spinner or a layout shift. Duration matches
              the ~200ms voice popover.tsx/dropdown-menu.tsx already established. */}
            <m.div
              className="min-w-0"
              animate={{ opacity: isFetching ? 0.5 : 1 }}
              transition={{ duration: 0.15 }}
            >
              <ScrollArea>
                <DataGridTable />
                <ScrollBar orientation="horizontal" />
              </ScrollArea>
            </m.div>
          </CardTable>
          {/* DataGridPagination already draws the top border. */}
          <CardFooter className="border-t-0">
            <DataGridPagination />
          </CardFooter>
        </Card>
      </m.div>
      <StaffFormDialog
        open={formDialog !== null}
        onOpenChange={(open) => {
          if (!open) setFormDialog(null);
        }}
        mode={formDialog?.mode ?? "create"}
        staffId={formDialog?.mode === "edit" ? formDialog.staffId : undefined}
      />
      <ExitStaffDialog
        open={exitDialog !== null}
        onOpenChange={(open) => {
          if (!open) setExitDialog(null);
        }}
        staffIds={exitDialog?.staffIds ?? []}
        staffNames={exitDialog?.staffNames}
      />
      {deleteTarget && (
        <DeleteStaffDialog
          onOpenChange={(open) => {
            if (!open) setDeleteTarget(null);
          }}
          onDeleted={() => {
            // A deleted row must not stay in "Exit selected".
            setRowSelection(({ [deleteTarget.id]: _deleted, ...rest }) => rest);
          }}
          staffId={deleteTarget.id}
          name={deleteTarget.name}
        />
      )}
      <StaffDetailSheet
        row={detailRow}
        canDelete={detailRow !== null && canDeleteStaff(currentUser, detailRow)}
        onOpenChange={(open) => {
          if (!open) setDetailRow(null);
        }}
        onEdit={(id) => {
          setDetailRow(null);
          setFormDialog({ mode: "edit", staffId: id });
        }}
        onExit={(id, name) => {
          setDetailRow(null);
          setExitDialog({ staffIds: [id], staffNames: [name] });
        }}
        onDelete={(id, name) => {
          setDetailRow(null);
          setDeleteTarget({ id, name });
        }}
      />
    </DataGrid>
  );
}
