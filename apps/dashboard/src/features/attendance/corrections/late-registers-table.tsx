"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslations } from "next-intl";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { EmptyState } from "@schoolhub/ui";
import { ClipboardClock } from "lucide-react";

import { CursorDataGridCard } from "@/components/cursor-data-grid-card";
import { CorrectionsFilters } from "@/features/attendance/corrections/corrections-filters";
import {
  canDecideLateRegister,
  useLateRegisterColumns,
} from "@/features/attendance/corrections/late-register-columns";
import { LateRegisterDecisionDialog } from "@/features/attendance/corrections/late-register-decision-dialog";
import { LateRegisterSheet } from "@/features/attendance/corrections/late-register-sheet";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCursorList } from "@/hooks/use-cursor-list";
import { hideableColumnIds, useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { FILTER_ALL } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type CorrectionAction, type LateRegisterRecord } from "@/services";
import {
  CORRECTION_STATUS_PENDING,
  CORRECTIONS_DEFAULT_SORTING,
  CORRECTIONS_SORTABLE_IDS,
} from "@/services/modules/attendance-corrections/attendance-corrections-constant";
import {
  mineFilterToMine,
  statusFilterToStatus,
} from "@/services/modules/attendance-corrections/attendance-corrections-helper";
import {
  LATE_REGISTERS_LIST_RESOURCE,
  LATE_REGISTERS_ORDERING,
  LATE_REGISTERS_PAGE_SIZE,
  LATE_REGISTERS_QUERY_MODULE,
  LATE_REGISTERS_URL_FILTERS,
} from "@/services/modules/late-registers/late-registers-constant";

/**
 * The registers sent after their day was locked, newest first, pending by default: the viewer's
 * own, and those they may approve. The sheet and the decision dialog are mounted only while open.
 */
export function LateRegistersTable() {
  const t = useTranslations("attendance");
  const { data: currentUser } = useCurrentUser();
  const canApprove = hasPermission(currentUser, "attendance.correction.approve");
  const [viewing, setViewing] = useState<LateRegisterRecord | null>(null);
  const [deciding, setDeciding] = useState<{
    record: LateRegisterRecord;
    action: CorrectionAction;
  } | null>(null);
  const handleDecide = useCallback((record: LateRegisterRecord, action: CorrectionAction) => {
    // From the sheet, the dialog takes its place.
    setViewing(null);
    setDeciding({ record, action });
  }, []);

  const columns = useLateRegisterColumns({
    user: currentUser,
    canApprove,
    onOpen: setViewing,
    onDecide: handleDecide,
  });
  const hideableIds = useMemo(() => hideableColumnIds(columns), [columns]);
  const { filters, setFilters, sorting, columnVisibility, onColumnVisibilityChange } =
    useDataGridUrlState({
      filters: LATE_REGISTERS_URL_FILTERS,
      sortableIds: CORRECTIONS_SORTABLE_IDS,
      defaultSorting: CORRECTIONS_DEFAULT_SORTING,
      hideableIds,
      trimSearch: true,
    });
  // Pending is the queue itself, not a narrowing of it.
  const hasActiveFilter =
    filters.mine !== "" ||
    (filters.status !== CORRECTION_STATUS_PENDING && filters.status !== FILTER_ALL);

  const list = useCursorList({
    resetKey: [filters.status, filters.mine].join("|"),
    queryKey: (cursor) =>
      queryKeys.list(LATE_REGISTERS_QUERY_MODULE, LATE_REGISTERS_LIST_RESOURCE, {
        cursor,
        pageSize: LATE_REGISTERS_PAGE_SIZE,
        status: filters.status,
        mine: filters.mine,
      }),
    queryFn: (cursor) =>
      Services.lateRegisters.fetchLateRegisterPage({
        cursor,
        pageSize: LATE_REGISTERS_PAGE_SIZE,
        ordering: LATE_REGISTERS_ORDERING,
        status: statusFilterToStatus(filters.status),
        mine: mineFilterToMine(filters.mine),
      }),
  });

  const table = useReactTable({
    data: list.rows,
    columns,
    state: { sorting, columnVisibility },
    onColumnVisibilityChange,
    manualPagination: true,
    manualSorting: true,
    getRowId: (record) => record.id,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <>
      <CursorDataGridCard
        list={list}
        table={table}
        caption={t("lateRegisters.caption")}
        paginationLabel={t("lateRegisters.pagination")}
        loadErrorMessage={t("lateRegisters.loadError")}
        filters={<CorrectionsFilters values={filters} onChange={setFilters} />}
        emptyState={
          <EmptyState
            icon={ClipboardClock}
            title={t(hasActiveFilter ? "lateRegisters.noMatches" : "lateRegisters.emptyTitle")}
            description={t(
              hasActiveFilter
                ? "corrections.noMatchesDescription"
                : "lateRegisters.emptyDescription",
            )}
          />
        }
      />
      {viewing && (
        <LateRegisterSheet
          record={viewing}
          onOpenChange={(open) => {
            if (!open) setViewing(null);
          }}
          onDecide={
            canDecideLateRegister(viewing, currentUser, canApprove) ? handleDecide : undefined
          }
        />
      )}
      {deciding && (
        <LateRegisterDecisionDialog
          record={deciding.record}
          action={deciding.action}
          onOpenChange={(open) => {
            if (!open) setDeciding(null);
          }}
        />
      )}
    </>
  );
}
