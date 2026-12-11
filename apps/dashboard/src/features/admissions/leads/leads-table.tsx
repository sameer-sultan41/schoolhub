"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { EmptyState } from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";
import { Users } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { FILTER_ALL } from "@/lib/constants";
import { toOrdering } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type LeadRecord, type LeadStage } from "@/services";
import {
  LEADS_ACTIONS_COLUMN_ID,
  LEADS_DEFAULT_SORTING,
  LEADS_HIDEABLE_IDS,
  LEADS_RESOURCE,
  LEADS_SORT_FIELD,
  LEADS_SORTABLE_IDS,
  LEADS_URL_FILTERS,
} from "@/services/modules/admissions/leads/leads-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { ConvertLeadDialog } from "./convert-lead-dialog";
import { useLeadColumns } from "./lead-columns";
import { LeadFilters } from "./lead-filters";
import { LeadStageDialog } from "./lead-stage-dialog";

/**
 * The `/admissions/leads` queue: server paginated and searched through
 * `Services.leads.fetchLeadPage`, soonest follow-up first (D4: no AI score yet). A follow-up is
 * overdue against the time the page was fetched, so the highlight matches the rows shown. Each
 * dialog is mounted only while open. Buttons follow the viewer's keys; the API enforces.
 */
export function LeadsTable() {
  const t = useTranslations("admissions.leads");

  const [stageTarget, setStageTarget] = useState<LeadRecord | null>(null);
  const [convertTarget, setConvertTarget] = useState<LeadRecord | null>(null);

  const { data: currentUser } = useCurrentUser();
  const canUpdate = hasPermission(currentUser, "admissions.lead.update");
  const canConvert = hasPermission(currentUser, "admissions.lead.convert");

  // Stable, so the columns' own `useMemo` skips a rebuild on a keystroke or a page change.
  const onStage = useCallback((record: LeadRecord) => {
    setStageTarget(record);
  }, []);
  const onConvert = useCallback((record: LeadRecord) => {
    setConvertTarget(record);
  }, []);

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
    filters: LEADS_URL_FILTERS,
    sortableIds: LEADS_SORTABLE_IDS,
    defaultSorting: LEADS_DEFAULT_SORTING,
    hideableIds: LEADS_HIDEABLE_IDS,
    trimSearch: true,
  });

  const hasActiveFilter = search !== "" || filters.stage !== FILTER_ALL;
  const ordering = toOrdering(sorting, LEADS_SORT_FIELD);
  const page = pagination.pageIndex + 1;
  const pageSize = pagination.pageSize;
  const stage = filters.stage === FILTER_ALL ? undefined : (filters.stage as LeadStage);

  const query = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, LEADS_RESOURCE, {
      page,
      pageSize,
      search,
      ordering,
      stage,
    }),
    queryFn: () =>
      Services.leads.fetchLeadPage({
        page,
        pageSize,
        search: search || undefined,
        ordering,
        stage,
      }),
    placeholderData: keepPreviousData,
  });

  const columns = useLeadColumns(
    { canUpdate, canConvert, onStage, onConvert },
    query.dataUpdatedAt,
  );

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
  const showActions = canUpdate || canConvert;
  const visibility = useMemo(
    () => ({ ...columnVisibility, [LEADS_ACTIONS_COLUMN_ID]: showActions }),
    [columnVisibility, showActions],
  );

  const table = useReactTable({
    data: rows,
    columns,
    pageCount,
    state: { pagination, sorting, columnVisibility: visibility },
    onPaginationChange,
    onSortingChange,
    onColumnVisibilityChange,
    manualPagination: true,
    manualSorting: true,
    getRowId: (record) => record.id,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <>
      <PagedGridCard
        table={table}
        query={query}
        totalCount={totalCount}
        isStalePage={isStalePage}
        caption={t("list.caption")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <LeadFilters
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            stage={filters.stage}
            onStageChange={(value) => {
              setFilters({ stage: value });
            }}
          />
        }
        emptyState={
          <EmptyState
            icon={Users}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      {stageTarget && (
        <LeadStageDialog
          open
          onOpenChange={(open) => {
            if (!open) setStageTarget(null);
          }}
          record={stageTarget}
        />
      )}
      {convertTarget && (
        <ConvertLeadDialog
          open
          onOpenChange={(open) => {
            if (!open) setConvertTarget(null);
          }}
          record={convertTarget}
        />
      )}
    </>
  );
}
