"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { EmptyState } from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";
import { Inbox } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hideableColumnIds, useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { useUrlParams } from "@/hooks/use-url-params";
import { FILTER_ALL } from "@/lib/constants";
import { isUuid, toOrdering } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type EnquiryRecord, type EnquirySource, type EnquiryStatus } from "@/services";
import {
  ENQUIRIES_DEFAULT_SORTING,
  ENQUIRIES_RESOURCE,
  ENQUIRIES_SORT_FIELD,
  ENQUIRIES_SORTABLE_IDS,
  ENQUIRIES_URL_FILTERS,
  ENQUIRY_DETAIL_URL_KEY,
} from "@/services/modules/admissions/enquiries/enquiries-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { CloseEnquiryDialog } from "./close-enquiry-dialog";
import { ConvertEnquiryDialog } from "./convert-enquiry-dialog";
import { useEnquiryColumns } from "./enquiry-columns";
import { EnquiryDetailSheet } from "./enquiry-detail-sheet";
import { EnquiryFilters } from "./enquiry-filters";

/**
 * The `/admissions/enquiries` list: server paginated, sorted and searched through
 * `Services.enquiries.fetchEnquiryPage`, newest first. `?enquiry=<id>` opens one enquiry's
 * detail over it (the duplicate warning links there). Each dialog is mounted only while open.
 * Buttons follow the viewer's keys; the API enforces.
 */
export function EnquiriesTable() {
  const t = useTranslations("admissions.enquiries");

  const [convertTarget, setConvertTarget] = useState<EnquiryRecord | null>(null);
  const [closeTarget, setCloseTarget] = useState<EnquiryRecord | null>(null);

  const { data: currentUser } = useCurrentUser();
  // Converting to a lead takes the lead's create key (module doc §20), which reception holds.
  const canConvert = hasPermission(currentUser, "admissions.lead.create");
  const canUpdate = hasPermission(currentUser, "admissions.enquiry.update");

  // The open detail lives in the URL beside the list state, so opening one keeps the page.
  const { searchParams, setParams } = useUrlParams();
  const detailParam = searchParams.get(ENQUIRY_DETAIL_URL_KEY) ?? "";
  const detailId = isUuid(detailParam) ? detailParam : null;

  // Stable, so the columns' own `useMemo` skips a rebuild on a keystroke or a page change.
  const onView = useCallback(
    (record: EnquiryRecord) => {
      setParams({ [ENQUIRY_DETAIL_URL_KEY]: record.id });
    },
    [setParams],
  );
  const onConvert = useCallback((record: EnquiryRecord) => {
    setConvertTarget(record);
  }, []);
  const onClose = useCallback((record: EnquiryRecord) => {
    setCloseTarget(record);
  }, []);

  const columns = useEnquiryColumns({ canConvert, canUpdate, onView, onConvert, onClose });
  const hideableIds = useMemo(() => hideableColumnIds(columns), [columns]);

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
    filters: ENQUIRIES_URL_FILTERS,
    sortableIds: ENQUIRIES_SORTABLE_IDS,
    defaultSorting: ENQUIRIES_DEFAULT_SORTING,
    hideableIds,
    trimSearch: true,
  });

  const hasActiveFilter =
    search !== "" || filters.status !== FILTER_ALL || filters.source !== FILTER_ALL;
  const ordering = toOrdering(sorting, ENQUIRIES_SORT_FIELD);
  const page = pagination.pageIndex + 1;
  const pageSize = pagination.pageSize;
  const status = filters.status === FILTER_ALL ? undefined : (filters.status as EnquiryStatus);
  const source = filters.source === FILTER_ALL ? undefined : (filters.source as EnquirySource);

  const query = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, ENQUIRIES_RESOURCE, {
      page,
      pageSize,
      search,
      ordering,
      status,
      source,
    }),
    queryFn: () =>
      Services.enquiries.fetchEnquiryPage({
        page,
        pageSize,
        search: search || undefined,
        ordering,
        status,
        source,
      }),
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

  // The actions column always shows: every reader has View.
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
    <>
      <PagedGridCard
        table={table}
        query={query}
        totalCount={totalCount}
        isStalePage={isStalePage}
        caption={t("list.caption")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <EnquiryFilters
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            status={filters.status}
            onStatusChange={(value) => {
              setFilters({ status: value });
            }}
            source={filters.source}
            onSourceChange={(value) => {
              setFilters({ source: value });
            }}
          />
        }
        emptyState={
          <EmptyState
            icon={Inbox}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      {detailId && (
        <EnquiryDetailSheet
          enquiryId={detailId}
          onOpenChange={(open) => {
            if (!open) setParams({ [ENQUIRY_DETAIL_URL_KEY]: null });
          }}
        />
      )}
      {convertTarget && (
        <ConvertEnquiryDialog
          open
          onOpenChange={(open) => {
            if (!open) setConvertTarget(null);
          }}
          record={convertTarget}
        />
      )}
      {closeTarget && (
        <CloseEnquiryDialog
          open
          onOpenChange={(open) => {
            if (!open) setCloseTarget(null);
          }}
          record={closeTarget}
        />
      )}
    </>
  );
}
