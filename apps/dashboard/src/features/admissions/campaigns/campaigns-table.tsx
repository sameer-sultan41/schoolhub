"use client";

import { useCallback, useMemo, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { getCoreRowModel, useReactTable } from "@tanstack/react-table";
import { EmptyState } from "@schoolhub/ui";
import { isOffsetPagination } from "@schoolhub/types";
import { Megaphone } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hideableColumnIds, useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { usePageClamp } from "@/hooks/use-page-clamp";
import { useAcademicSessions } from "@/hooks/use-reference-data";
import { FILTER_ALL } from "@/lib/constants";
import { toOrdering } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type AdmissionCampaignRecord, type AdmissionCampaignStatus } from "@/services";
import {
  CAMPAIGNS_ACTIONS_COLUMN_ID,
  CAMPAIGNS_DEFAULT_SORTING,
  CAMPAIGNS_RESOURCE,
  CAMPAIGNS_SORT_FIELD,
  CAMPAIGNS_SORTABLE_IDS,
  CAMPAIGNS_URL_FILTERS,
} from "@/services/modules/admissions/campaigns/campaigns-constant";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { CampaignFilters } from "./campaign-filters";
import { CampaignFormDialog } from "./campaign-form-dialog";
import { CampaignLifecycleDialog, type CampaignLifecycleVerb } from "./campaign-lifecycle-dialog";
import { useCampaignColumns } from "./campaign-columns";
import { CloneCampaignDialog } from "./clone-campaign-dialog";

/**
 * The `/admissions/campaigns` list: the school's campaigns, server paginated, sorted and
 * searched through `Services.admissionCampaigns.fetchCampaignPage`, with the edit, publish,
 * close and clone dialogs. The view state lives in the URL; each dialog is mounted only while
 * open. Buttons follow the viewer's keys; the API enforces.
 */
export function CampaignsTable() {
  const t = useTranslations("admissions.campaigns");

  const [editTarget, setEditTarget] = useState<AdmissionCampaignRecord | null>(null);
  const [cloneTarget, setCloneTarget] = useState<AdmissionCampaignRecord | null>(null);
  const [lifecycle, setLifecycle] = useState<{
    verb: CampaignLifecycleVerb;
    record: AdmissionCampaignRecord;
  } | null>(null);

  const { data: currentUser } = useCurrentUser();
  const canUpdate = hasPermission(currentUser, "admissions.campaign.update");
  const canPublish = hasPermission(currentUser, "admissions.campaign.publish");
  const canCreate = hasPermission(currentUser, "admissions.campaign.create");

  const sessionsQuery = useAcademicSessions();
  const sessionName = useMemo(() => {
    const names = new Map((sessionsQuery.data ?? []).map((session) => [session.id, session.name]));
    return (id: string) => names.get(id);
  }, [sessionsQuery.data]);

  // Stable, so the columns' own `useMemo` skips a rebuild on a keystroke or a page change.
  const onEdit = useCallback((record: AdmissionCampaignRecord) => {
    setEditTarget(record);
  }, []);
  const onPublish = useCallback((record: AdmissionCampaignRecord) => {
    setLifecycle({ verb: "publish", record });
  }, []);
  const onClose = useCallback((record: AdmissionCampaignRecord) => {
    setLifecycle({ verb: "close", record });
  }, []);
  const onClone = useCallback((record: AdmissionCampaignRecord) => {
    setCloneTarget(record);
  }, []);

  const columns = useCampaignColumns(
    { canUpdate, canPublish, canCreate, onEdit, onPublish, onClose, onClone },
    sessionName,
  );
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
    filters: CAMPAIGNS_URL_FILTERS,
    sortableIds: CAMPAIGNS_SORTABLE_IDS,
    defaultSorting: CAMPAIGNS_DEFAULT_SORTING,
    hideableIds,
    trimSearch: true,
  });

  const hasActiveFilter = search !== "" || filters.status !== FILTER_ALL || filters.session !== "";
  const ordering = toOrdering(sorting, CAMPAIGNS_SORT_FIELD);
  const page = pagination.pageIndex + 1;
  const pageSize = pagination.pageSize;
  const status =
    filters.status === FILTER_ALL ? undefined : (filters.status as AdmissionCampaignStatus);

  const query = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, CAMPAIGNS_RESOURCE, {
      page,
      pageSize,
      search,
      ordering,
      status,
      academicSessionId: filters.session,
    }),
    queryFn: () =>
      Services.admissionCampaigns.fetchCampaignPage({
        page,
        pageSize,
        search: search || undefined,
        ordering,
        status,
        academicSessionId: filters.session || undefined,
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
  const showActions = canUpdate || canPublish || canCreate;
  const visibility = useMemo(
    () => ({ ...columnVisibility, [CAMPAIGNS_ACTIONS_COLUMN_ID]: showActions }),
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
          <CampaignFilters
            searchInput={searchInput}
            onSearchInputChange={setSearchInput}
            status={filters.status}
            onStatusChange={(value) => {
              setFilters({ status: value });
            }}
            sessionId={filters.session}
            onSessionIdChange={(value) => {
              setFilters({ session: value });
            }}
          />
        }
        emptyState={
          <EmptyState
            icon={Megaphone}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      {editTarget && (
        <CampaignFormDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditTarget(null);
          }}
          record={editTarget}
        />
      )}
      {cloneTarget && (
        <CloneCampaignDialog
          open
          onOpenChange={(open) => {
            if (!open) setCloneTarget(null);
          }}
          record={cloneTarget}
        />
      )}
      {lifecycle && (
        <CampaignLifecycleDialog
          open
          onOpenChange={(open) => {
            if (!open) setLifecycle(null);
          }}
          verb={lifecycle.verb}
          record={lifecycle.record}
        />
      )}
    </>
  );
}
