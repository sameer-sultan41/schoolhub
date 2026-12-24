"use client";

import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { EmptyState } from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";
import { ClipboardList } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { FILTER_ALL } from "@/lib/constants";
import { toOrdering } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type ApplicationStatus } from "@/services";
import {
  APPLICATIONS_DEFAULT_SORTING,
  APPLICATIONS_HIDEABLE_IDS,
  APPLICATIONS_RESOURCE,
  APPLICATIONS_SORT_FIELD,
  APPLICATIONS_SORTABLE_IDS,
  APPLICATIONS_URL_FILTERS,
} from "@/services/modules/admissions/applications/applications-constant";
import {
  ALL_CAMPAIGNS_QUERY,
  CAMPAIGNS_RESOURCE,
} from "@/services/modules/admissions/campaigns/campaigns-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { ApplicationFilters } from "./application-filters";
import { useApplicationColumns } from "./application-columns";

/**
 * The `/admissions/applications` list: server paginated and searched through
 * `Services.applications.fetchApplicationPage`, newest submission first. Filters are the status
 * and, for a viewer who may read campaigns, the campaign. Every action lives on the
 * application's own page.
 */
export function ApplicationsTable() {
  const t = useTranslations("admissions.applications");
  const { data: currentUser } = useCurrentUser();
  const canViewCampaigns = hasPermission(currentUser, "admissions.campaign.view");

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
    filters: APPLICATIONS_URL_FILTERS,
    sortableIds: APPLICATIONS_SORTABLE_IDS,
    defaultSorting: APPLICATIONS_DEFAULT_SORTING,
    hideableIds: APPLICATIONS_HIDEABLE_IDS,
    trimSearch: true,
  });

  const hasActiveFilter =
    search !== "" || filters.status !== FILTER_ALL || filters.campaign !== FILTER_ALL;
  const ordering = toOrdering(sorting, APPLICATIONS_SORT_FIELD);
  const page = pagination.pageIndex + 1;
  const pageSize = pagination.pageSize;
  const status = filters.status === FILTER_ALL ? undefined : (filters.status as ApplicationStatus);
  const campaignId = filters.campaign === FILTER_ALL ? undefined : filters.campaign;

  const query = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, APPLICATIONS_RESOURCE, {
      page,
      pageSize,
      search,
      ordering,
      status,
      campaignId,
    }),
    queryFn: () =>
      Services.applications.fetchApplicationPage({
        page,
        pageSize,
        search: search || undefined,
        ordering,
        status,
        campaignId,
      }),
    placeholderData: keepPreviousData,
  });

  const campaignsQuery = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, CAMPAIGNS_RESOURCE, ALL_CAMPAIGNS_QUERY),
    queryFn: () => Services.admissionCampaigns.fetchCampaignPage(ALL_CAMPAIGNS_QUERY),
    enabled: canViewCampaigns,
  });
  const campaigns = useMemo(() => campaignsQuery.data?.items ?? [], [campaignsQuery.data]);

  const columns = useApplicationColumns();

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
    state: { pagination, sorting, columnVisibility },
    onPaginationChange,
    onSortingChange,
    onColumnVisibilityChange,
    manualPagination: true,
    manualSorting: true,
    getRowId: (record) => record.id,
    getCoreRowModel: getCoreRowModel(),
  });

  return (
    <PagedGridCard
      table={table}
      query={query}
      totalCount={totalCount}
      isStalePage={isStalePage}
      caption={t("list.caption")}
      loadErrorMessage={t("list.loadError")}
      filters={
        <ApplicationFilters
          searchInput={searchInput}
          onSearchInputChange={setSearchInput}
          status={filters.status}
          onStatusChange={(value) => {
            setFilters({ status: value });
          }}
          campaign={filters.campaign}
          onCampaignChange={(value) => {
            setFilters({ campaign: value });
          }}
          campaigns={campaigns}
        />
      }
      emptyState={
        <EmptyState
          icon={ClipboardList}
          title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
          description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
        />
      }
    />
  );
}
