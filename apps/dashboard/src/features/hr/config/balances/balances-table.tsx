"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import {
  EmptyState,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@schoolhub/ui";
import { Wallet } from "lucide-react";

import { CursorDataGridCard } from "@/components/cursor-data-grid-card";
import { useCollectionList } from "@/hooks/use-collection-list";
import { useCurrentUser } from "@/hooks/use-current-user";
import { FILTER_ALL } from "@/lib/constants";
import { Services, type LeaveBalanceRecord } from "@/services";
import {
  LEAVE_BALANCES_DEFAULT_SORTING,
  LEAVE_BALANCES_HR_LIST_RESOURCE,
  LEAVE_BALANCES_PAGE_SIZE,
  LEAVE_BALANCES_QUERY_MODULE,
  LEAVE_BALANCES_SORT_FIELD,
  LEAVE_BALANCES_URL_FILTERS,
} from "@/services/modules/leave-balances/leave-balances-constant";
import {
  isOwnBalance,
  recentLeaveYears,
} from "@/services/modules/leave-balances/leave-balances-helper";
import { LeaveTypeFilter } from "@/features/hr/config/shared/leave-type-filter";
import { AdjustBalanceDialog } from "./adjust-balance-dialog";
import { AdjustmentHistorySheet } from "./adjustment-history-sheet";
import { useBalanceColumns } from "./balance-columns";

/**
 * Every staff balance in the viewer's HR scope, by leave type and leave year, with Adjust and the
 * adjustment history per row. Adjust is disabled on the viewer's own balance: the server refuses
 * it. Its query resource is HR's own, never My leave's.
 */
export function BalancesTable() {
  const t = useTranslations("hr.balances");
  const { data: currentUser } = useCurrentUser();
  const [adjustTarget, setAdjustTarget] = useState<LeaveBalanceRecord | null>(null);
  const [historyTarget, setHistoryTarget] = useState<LeaveBalanceRecord | null>(null);

  const isOwn = useCallback(
    (record: LeaveBalanceRecord) => isOwnBalance(record, currentUser),
    [currentUser],
  );
  const columns = useBalanceColumns({
    isOwn,
    onAdjust: setAdjustTarget,
    onHistory: setHistoryTarget,
  });

  const { list, table, state, hasActiveFilter } = useCollectionList({
    columns,
    queryModule: LEAVE_BALANCES_QUERY_MODULE,
    listResource: LEAVE_BALANCES_HR_LIST_RESOURCE,
    urlFilters: LEAVE_BALANCES_URL_FILTERS,
    sortField: LEAVE_BALANCES_SORT_FIELD,
    defaultSorting: LEAVE_BALANCES_DEFAULT_SORTING,
    pageSize: LEAVE_BALANCES_PAGE_SIZE,
    fetchPage: ({ cursor, pageSize, ordering, filters }) =>
      Services.leaveBalances.fetchLeaveBalancePage({
        cursor,
        pageSize,
        ordering,
        leaveType: filters.leaveType,
        year: filters.year ? Number(filters.year) : undefined,
      }),
  });

  return (
    <>
      <CursorDataGridCard
        list={list}
        table={table}
        caption={t("list.caption")}
        paginationLabel={t("list.pagination")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <>
            <LeaveTypeFilter
              value={state.filters.leaveType}
              onChange={(leaveType) => {
                state.setFilters({ leaveType });
              }}
            />
            <Select
              value={state.filters.year || FILTER_ALL}
              onValueChange={(year) => {
                state.setFilters({ year: year === FILTER_ALL ? "" : year });
              }}
            >
              <SelectTrigger className="w-full sm:w-36" aria-label={t("list.year")}>
                <SelectValue placeholder={t("list.year")} />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={FILTER_ALL}>{t("list.allYears")}</SelectItem>
                {recentLeaveYears(new Date().getFullYear()).map((year) => (
                  <SelectItem key={year} value={String(year)}>
                    {t("list.yearOption", { year })}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </>
        }
        emptyState={
          <EmptyState
            icon={Wallet}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      {adjustTarget && (
        <AdjustBalanceDialog
          balance={adjustTarget}
          onOpenChange={(open) => {
            if (!open) setAdjustTarget(null);
          }}
        />
      )}
      {historyTarget && (
        <AdjustmentHistorySheet
          balance={historyTarget}
          onOpenChange={(open) => {
            if (!open) setHistoryTarget(null);
          }}
        />
      )}
    </>
  );
}
