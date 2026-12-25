"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { BookUp } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { AssessFineDialog } from "@/features/library/fines/assess-fine-dialog";
import { LOAN_STATUS_LABEL_KEY } from "@/features/library/shared/circulation-labels";
import { ClearMemberFilter } from "@/features/library/shared/clear-member-filter";
import { useCirculationPermissions } from "@/features/library/shared/use-circulation-permissions";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { filterToPick, pickToFilter } from "@/lib/filter-values";
import { Services, type BookIssueRecord, type BookIssuesQuery } from "@/services";
import {
  LOAN_STATUSES,
  LOANS_ACTIONS_COLUMN_ID,
  LOANS_DEFAULT_SORTING,
  LOANS_RESOURCE,
  LOANS_SORT_FIELD,
  LOANS_SORTABLE_IDS,
  LOANS_URL_FILTERS,
} from "@/services/modules/library/issues/book-issues-constant";
import { parseLoanStatus } from "@/services/modules/library/issues/book-issues-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { useLoanColumns } from "./loan-columns";
import { MarkLostDialog } from "./mark-lost-dialog";
import { RenewLoanDialog } from "./renew-loan-dialog";

type LoanAction = "renew" | "lost" | "fine";

function toFilterQuery(filters: { status: string; member: string }) {
  return { status: parseLoanStatus(filters.status), memberId: filters.member || undefined };
}

/** The loans, server paginated and sorted, with the view state in the URL. Each dialog is mounted
 * only while open. */
export function LoansTable() {
  const t = useTranslations("library");
  const [open, setOpen] = useState<{ action: LoanAction; loan: BookIssueRecord } | null>(null);
  const { canRenew, canMarkLost, canAssessFines, canReadFines } = useCirculationPermissions();

  const handleRenew = useCallback((loan: BookIssueRecord) => {
    setOpen({ action: "renew", loan });
  }, []);
  const handleMarkLost = useCallback((loan: BookIssueRecord) => {
    setOpen({ action: "lost", loan });
  }, []);
  const handleAssess = useCallback((loan: BookIssueRecord) => {
    setOpen({ action: "fine", loan });
  }, []);
  const columns = useLoanColumns({
    canRenew,
    canMarkLost,
    canAssess: canAssessFines,
    canReadFines,
    onRenew: handleRenew,
    onMarkLost: handleMarkLost,
    onAssess: handleAssess,
  });

  const list = usePagedList<BookIssueRecord, "status" | "member", BookIssuesQuery>({
    queryModule: LIBRARY_QUERY_MODULE,
    resource: LOANS_RESOURCE,
    columns,
    urlFilters: LOANS_URL_FILTERS,
    sortField: LOANS_SORT_FIELD,
    sortableIds: LOANS_SORTABLE_IDS,
    defaultSorting: LOANS_DEFAULT_SORTING,
    actionsColumnId: LOANS_ACTIONS_COLUMN_ID,
    showActions: canRenew || canMarkLost || canReadFines,
    toFilterQuery,
    fetchPage: Services.bookIssues.fetchBookIssuePage,
  });
  const { status, member } = list.filters;
  const hasActiveFilter = status !== FILTER_ALL || member !== "";

  function handleOpenChange(isOpen: boolean) {
    if (!isOpen) setOpen(null);
  }

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("loans.list.caption")}
        loadErrorMessage={t("loans.list.loadError")}
        filters={
          <>
            <FilterSelect
              label={t("loans.filters.status")}
              allLabel={t("loans.filters.anyStatus")}
              value={filterToPick(status)}
              onChange={(value) => {
                list.setFilters({ status: pickToFilter(value) });
              }}
              options={LOAN_STATUSES.map((value) => ({
                id: value,
                name: enumLabel(t, LOAN_STATUS_LABEL_KEY, value),
              }))}
            />
            {member && (
              <ClearMemberFilter
                onClear={() => {
                  list.setFilters({ member: "" });
                }}
              />
            )}
          </>
        }
        emptyState={
          <EmptyState
            icon={BookUp}
            title={t(hasActiveFilter ? "list.noMatches" : "loans.list.emptyTitle")}
            description={t(
              hasActiveFilter ? "list.noMatchesDescription" : "loans.list.emptyDescription",
            )}
          />
        }
      />
      {open?.action === "renew" && (
        <RenewLoanDialog loan={open.loan} onOpenChange={handleOpenChange} />
      )}
      {open?.action === "lost" && (
        <MarkLostDialog loan={open.loan} onOpenChange={handleOpenChange} />
      )}
      {open?.action === "fine" && (
        <AssessFineDialog loan={open.loan} onOpenChange={handleOpenChange} />
      )}
    </>
  );
}
