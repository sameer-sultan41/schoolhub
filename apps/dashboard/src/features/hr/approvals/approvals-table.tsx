"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getCoreRowModel, useReactTable, type RowSelectionState } from "@tanstack/react-table";
import {
  Button,
  Card,
  CardFooter,
  CardHeader,
  CardHeading,
  CardTable,
  CardToolbar,
  cn,
  DATA_GRID_CARD_CLASSNAME,
  DataGrid,
  DataGridColumnVisibility,
  DataGridPagination,
  DataGridTable,
  EmptyState,
  ScrollArea,
  ScrollBar,
} from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";
import { CheckCheck, Inbox } from "lucide-react";

import { DASHBOARD_DATA_GRID_LABELS } from "@/app/(app)/shell/data-grid-labels";
import { LoadErrorCard } from "@/components/load-error-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { resolveErrorMessage } from "@/lib/error-message";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type StaffLeaveDecision, type StaffLeaveRequestRecord } from "@/services";
import {
  APPROVALS_DEFAULT_SORTING,
  APPROVALS_HIDEABLE_IDS,
  APPROVALS_QUEUE_ALL,
  APPROVALS_SORTABLE_IDS,
  APPROVALS_URL_FILTERS,
  HR_LEAVE_MANAGE_PERMISSION,
  HR_LEAVE_VIEW_PERMISSION,
  STAFF_LEAVE_BULK_MAX,
  STAFF_LEAVE_LIST_RESOURCE,
  STAFF_LEAVE_QUERY_MODULE,
  STAFF_LEAVE_QUEUE_ORDERING,
  STAFF_LEAVE_STATUS_PENDING,
} from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import { AdminDecisionDialog } from "./admin-decision-dialog";
import { useApprovalColumns } from "./approval-columns";
import { ApprovalDecisionDialog } from "./approval-decision-dialog";
import { ApprovalDetailSheet } from "./approval-detail-sheet";
import { ApprovalFilters } from "./approval-filters";
import type { ApprovalOverride } from "./approval-row-actions";
import { BulkApproveDialog } from "./bulk-approve-dialog";
import { ReassignDialog } from "./reassign-dialog";

/** The one dialog open over the queue, if any; each is mounted only while open. */
type OpenDialog =
  | { kind: "decide"; request: StaffLeaveRequestRecord; action: StaffLeaveDecision }
  | { kind: "admin"; request: StaffLeaveRequestRecord; action: StaffLeaveDecision }
  | { kind: "reassign"; request: StaffLeaveRequestRecord }
  | { kind: "bulk"; requests: StaffLeaveRequestRecord[] };

/**
 * `/hr/approvals`: the pending staff leave requests whose current step the viewer may decide
 * (`awaiting_me`), soonest start first, page by page. A row opens its detail (reason, coverage,
 * balance, chain). Approve and Reject decide one request; selected rows are approved together
 * (at most `STAFF_LEAVE_BULK_MAX`). A holder of `hr.leave-request.view` can switch to every
 * pending request in scope, and a holder of `hr.leave-request.manage` reassigns a step or
 * decides it as administrator. The queue choice and the page live in the URL.
 */
export function ApprovalsTable() {
  const t = useTranslations("hr");
  const tErrors = useTranslations("errors");
  const { data: currentUser } = useCurrentUser();
  const canViewAll = hasPermission(currentUser, HR_LEAVE_VIEW_PERMISSION);
  const canManage = hasPermission(currentUser, HR_LEAVE_MANAGE_PERMISSION);

  const [viewing, setViewing] = useState<StaffLeaveRequestRecord | null>(null);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});

  // Stable, so the columns' own `useMemo` skips a rebuild on a page change.
  const handleDecide = useCallback(
    (request: StaffLeaveRequestRecord, action: StaffLeaveDecision) => {
      setDialog({ kind: "decide", request, action });
    },
    [],
  );
  const handleOverride = useCallback(
    (request: StaffLeaveRequestRecord, action: ApprovalOverride) => {
      if (action === "reassign") setDialog({ kind: "reassign", request });
      else
        setDialog({
          kind: "admin",
          request,
          action: action === "admin-approve" ? "approve" : "reject",
        });
    },
    [],
  );

  const {
    filters,
    setFilters,
    pagination,
    onPaginationChange,
    setPageIndex,
    columnVisibility,
    onColumnVisibilityChange,
  } = useDataGridUrlState({
    filters: APPROVALS_URL_FILTERS,
    sortableIds: APPROVALS_SORTABLE_IDS,
    defaultSorting: APPROVALS_DEFAULT_SORTING,
    hideableIds: APPROVALS_HIDEABLE_IDS,
    trimSearch: true,
  });
  // "All pending" is the wide read; without its key the URL's choice falls back to one's own.
  const isOwnQueue = !(canViewAll && filters.queue === APPROVALS_QUEUE_ALL);

  const columns = useApprovalColumns({
    user: currentUser,
    isOwnQueue,
    canManage,
    onDecide: handleDecide,
    onOverride: handleOverride,
  });

  const page = pagination.pageIndex + 1;
  const pageSize = pagination.pageSize;
  const query = useQuery({
    queryKey: queryKeys.list(STAFF_LEAVE_QUERY_MODULE, STAFF_LEAVE_LIST_RESOURCE, {
      page,
      pageSize,
      isOwnQueue,
    }),
    queryFn: () =>
      Services.staffLeaveRequests.fetchStaffLeavePage({
        page,
        pageSize,
        ordering: STAFF_LEAVE_QUEUE_ORDERING,
        status: STAFF_LEAVE_STATUS_PENDING,
        awaitingMe: isOwnQueue ? true : undefined,
      }),
    // Which queue to read depends on the viewer's keys.
    enabled: currentUser !== undefined,
    placeholderData: keepPreviousData,
  });

  const pageMeta = query.data?.pagination;
  const totalCount = pageMeta && isOffsetPagination(pageMeta) ? pageMeta.total_count : 0;
  const { pageCount, isStalePage } = usePageClamp({
    pageMeta,
    isPlaceholderData: query.isPlaceholderData,
    error: query.error,
    pageIndex: pagination.pageIndex,
    setPageIndex,
  });

  const rows = useMemo(() => query.data?.items ?? [], [query.data]);
  const table = useReactTable({
    data: rows,
    columns,
    pageCount,
    state: { pagination, rowSelection, columnVisibility },
    onPaginationChange,
    onRowSelectionChange: setRowSelection,
    onColumnVisibilityChange,
    manualPagination: true,
    manualSorting: true,
    enableRowSelection: isOwnQueue,
    getRowId: (request) => request.id,
    getCoreRowModel: getCoreRowModel(),
  });

  const selected = isOwnQueue ? table.getSelectedRowModel().rows.map((row) => row.original) : [];
  const tooMany = selected.length > STAFF_LEAVE_BULK_MAX;

  if (query.isError && !isStalePage) {
    return (
      <LoadErrorCard
        message={resolveErrorMessage(query.error, tErrors, t("approvals.loadError"))}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }

  const closeDialog = (open: boolean) => {
    if (!open) setDialog(null);
  };

  return (
    <>
      <DataGrid
        table={table}
        recordCount={totalCount}
        isLoading={query.isPending || isStalePage}
        onRowClick={setViewing}
        caption={t("approvals.caption")}
        tableLayout={{ cellBorder: true, columnsVisibility: true }}
        labels={DASHBOARD_DATA_GRID_LABELS}
        emptyState={
          <EmptyState
            icon={Inbox}
            title={t(isOwnQueue ? "approvals.emptyTitle" : "approvals.emptyAllTitle")}
            description={t(
              isOwnQueue ? "approvals.emptyDescription" : "approvals.emptyAllDescription",
            )}
          />
        }
      >
        <Card className={DATA_GRID_CARD_CLASSNAME}>
          <CardHeader className="flex flex-wrap items-center gap-2.5 py-3.5">
            <CardHeading>
              <div className="flex flex-wrap items-center gap-2.5">
                {canViewAll && (
                  <ApprovalFilters
                    queue={filters.queue}
                    onQueueChange={(queue) => {
                      setRowSelection({});
                      setFilters({ queue });
                    }}
                  />
                )}
              </div>
            </CardHeading>
            <CardToolbar>
              {selected.length > 0 && (
                <div className="flex flex-wrap items-center gap-2">
                  {tooMany && (
                    <span className="text-sm text-destructive">
                      {t("approvals.bulk.tooMany", { max: STAFF_LEAVE_BULK_MAX })}
                    </span>
                  )}
                  <Button
                    size="sm"
                    disabled={tooMany}
                    onClick={() => {
                      setDialog({ kind: "bulk", requests: selected });
                    }}
                  >
                    <CheckCheck aria-hidden="true" />
                    {t("approvals.bulk.button", { count: selected.length })}
                  </Button>
                </div>
              )}
              <DataGridColumnVisibility />
            </CardToolbar>
          </CardHeader>
          <div className={cn("min-w-0 transition-opacity", query.isFetching && "opacity-50")}>
            <ScrollArea>
              <CardTable>
                <DataGridTable />
              </CardTable>
              <ScrollBar orientation="horizontal" />
            </ScrollArea>
          </div>
          <CardFooter className="border-t-0">
            <DataGridPagination />
          </CardFooter>
        </Card>
      </DataGrid>
      <ApprovalDetailSheet
        request={viewing}
        onOpenChange={(open) => {
          if (!open) setViewing(null);
        }}
      />
      {dialog?.kind === "decide" && (
        <ApprovalDecisionDialog
          open
          onOpenChange={closeDialog}
          request={dialog.request}
          action={dialog.action}
        />
      )}
      {dialog?.kind === "admin" && (
        <AdminDecisionDialog
          open
          onOpenChange={closeDialog}
          request={dialog.request}
          action={dialog.action}
        />
      )}
      {dialog?.kind === "reassign" && (
        <ReassignDialog open onOpenChange={closeDialog} request={dialog.request} />
      )}
      {dialog?.kind === "bulk" && (
        <BulkApproveDialog
          open
          onOpenChange={(open) => {
            if (open) return;
            // The batch is decided either way; what stays pending is a new selection.
            setRowSelection({});
            setDialog(null);
          }}
          requests={dialog.requests}
        />
      )}
    </>
  );
}
