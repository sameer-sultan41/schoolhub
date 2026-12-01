"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { Megaphone } from "lucide-react";

import { CursorDataGridCard } from "@/components/cursor-data-grid-card";
import { useCollectionList } from "@/hooks/use-collection-list";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useCampuses } from "@/hooks/use-reference-data";
import { useUrlParams } from "@/hooks/use-url-params";
import { isUuid } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type AnnouncementRecord } from "@/services";
import {
  ANNOUNCEMENTS_DEFAULT_SORTING,
  ANNOUNCEMENTS_LIST_RESOURCE,
  ANNOUNCEMENTS_PAGE_SIZE,
  ANNOUNCEMENTS_QUERY_MODULE,
  ANNOUNCEMENTS_SORT_FIELD,
  ANNOUNCEMENTS_URL_FILTERS,
} from "@/services/modules/announcements/announcements-constant";
import {
  announcementStatusFilter,
  audienceTypeFilter,
} from "@/services/modules/announcements/announcements-helper";

import { useAnnouncementColumns, type AnnouncementAction } from "./announcement-columns";
import { AnnouncementDetailSheet } from "./announcement-detail-sheet";
import { AnnouncementFilters } from "./announcement-filters";
import { AnnouncementFormDialog } from "./announcement-form-dialog";
import { DeleteAnnouncementDialog } from "./delete-announcement-dialog";
import { PublishAnnouncementDialog } from "./publish-announcement-dialog";

/** The query-string key of the announcement whose sheet is open (ADR-0024). */
const DETAIL_PARAM = "id";

/**
 * `/communication/announcements`: every announcement the viewer's scope reaches, newest first,
 * searchable and filtered by status, audience and campus, all held in the URL. A row opens its
 * sheet (`?id=`, so a link to one works); its actions follow the key and the status (see
 * `useAnnouncementColumns`). Each dialog is mounted only while open.
 */
export function AnnouncementDirectoryTable() {
  const t = useTranslations("communication.announcements");
  const { data: user } = useCurrentUser();
  const permissions = {
    canUpdate: hasPermission(user, "communication.announcement.update"),
    canDelete: hasPermission(user, "communication.announcement.delete"),
    canPublish: hasPermission(user, "communication.announcement.publish"),
  };
  const canReadCampuses = hasPermission(user, "school.campus.view");
  const campuses = useCampuses({ enabled: canReadCampuses });

  const { searchParams, setParams } = useUrlParams();
  const rawId = searchParams.get(DETAIL_PARAM) ?? "";
  const openId = isUuid(rawId) ? rawId : "";

  const [target, setTarget] = useState<{
    action: AnnouncementAction;
    record: AnnouncementRecord;
  } | null>(null);
  const onAction = useCallback((action: AnnouncementAction, record: AnnouncementRecord) => {
    setTarget({ action, record });
  }, []);

  const columns = useAnnouncementColumns(permissions, onAction);
  const { list, table, state, hasActiveFilter } = useCollectionList({
    columns,
    queryModule: ANNOUNCEMENTS_QUERY_MODULE,
    listResource: ANNOUNCEMENTS_LIST_RESOURCE,
    urlFilters: ANNOUNCEMENTS_URL_FILTERS,
    sortField: ANNOUNCEMENTS_SORT_FIELD,
    defaultSorting: ANNOUNCEMENTS_DEFAULT_SORTING,
    pageSize: ANNOUNCEMENTS_PAGE_SIZE,
    fetchPage: ({ cursor, pageSize, ordering, search, filters }) =>
      Services.announcements.listAnnouncements({
        cursor,
        pageSize,
        ordering,
        search: search || undefined,
        status: announcementStatusFilter(filters.status),
        audienceType: audienceTypeFilter(filters.audience_type),
        campusId: filters.campus_id || undefined,
      }),
  });

  const close = (open: boolean) => {
    if (!open) setTarget(null);
  };

  return (
    <>
      <CursorDataGridCard
        list={list}
        table={table}
        caption={t("list.caption")}
        paginationLabel={t("list.pagination")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <AnnouncementFilters
            searchInput={state.searchInput}
            onSearchInputChange={state.setSearchInput}
            values={state.filters}
            onChange={state.setFilters}
            campuses={canReadCampuses ? (campuses.data ?? []) : undefined}
          />
        }
        onRowClick={(record) => {
          setParams({ [DETAIL_PARAM]: record.id });
        }}
        emptyState={
          <EmptyState
            icon={Megaphone}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      <AnnouncementDetailSheet
        announcementId={openId}
        onClose={() => {
          setParams({ [DETAIL_PARAM]: null });
        }}
        permissions={permissions}
        onAction={onAction}
      />
      {target?.action === "edit" && (
        <AnnouncementFormDialog open onOpenChange={close} record={target.record} />
      )}
      {target?.action === "publish" && (
        <PublishAnnouncementDialog open onOpenChange={close} announcement={target.record} />
      )}
      {target?.action === "delete" && (
        <DeleteAnnouncementDialog
          open
          onOpenChange={close}
          announcement={target.record}
          onDeleted={() => {
            setParams({ [DETAIL_PARAM]: null });
          }}
        />
      )}
    </>
  );
}
