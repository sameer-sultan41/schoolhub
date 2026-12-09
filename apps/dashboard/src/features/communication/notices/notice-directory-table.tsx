"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState, Skeleton } from "@schoolhub/ui";
import { ScrollText } from "lucide-react";

import { CursorDataGridCard } from "@/components/cursor-data-grid-card";
import { useCollectionList } from "@/hooks/use-collection-list";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useUrlParams } from "@/hooks/use-url-params";
import { isUuid } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type NoticeRecord } from "@/services";
import {
  NOTICES_APPROVER_URL_FILTERS,
  NOTICES_DEFAULT_SORTING,
  NOTICES_PAGE_SIZE,
  NOTICES_QUERY_MODULE,
  NOTICES_SORT_FIELD,
  NOTICES_STAFF_RESOURCE,
  NOTICES_URL_FILTERS,
} from "@/services/modules/notices/notices-constant";
import {
  acknowledgmentFilter,
  isStaffNotice,
  noticeStatusFilter,
  noticeTypeFilter,
} from "@/services/modules/notices/notices-helper";

import { NoticeActionDialog } from "./notice-action-dialog";
import { useNoticeColumns } from "./notice-columns";
import { NoticeDetailSheet } from "./notice-detail-sheet";
import { NoticeFilters } from "./notice-filters";
import { NoticeFormDialog } from "./notice-form-dialog";
import type { NoticeAction } from "./notice-lifecycle-actions";

/** The query-string key of the notice whose sheet is open (ADR-0024). */
const DETAIL_PARAM = "id";

interface NoticeListProps {
  /** An approver who does not author opens on the notices waiting for approval (D6). */
  approverQueue: boolean;
}

function NoticeList({ approverQueue }: NoticeListProps) {
  const t = useTranslations("communication.notices");
  const { searchParams, setParams } = useUrlParams();
  const rawId = searchParams.get(DETAIL_PARAM) ?? "";
  const openId = isUuid(rawId) ? rawId : "";

  const [target, setTarget] = useState<{ action: NoticeAction; notice: NoticeRecord } | null>(null);
  const onAction = useCallback((action: NoticeAction, notice: NoticeRecord) => {
    setTarget({ action, notice });
  }, []);

  const columns = useNoticeColumns();
  const { list, table, state, hasActiveFilter } = useCollectionList({
    columns,
    queryModule: NOTICES_QUERY_MODULE,
    listResource: NOTICES_STAFF_RESOURCE,
    urlFilters: approverQueue ? NOTICES_APPROVER_URL_FILTERS : NOTICES_URL_FILTERS,
    sortField: NOTICES_SORT_FIELD,
    defaultSorting: NOTICES_DEFAULT_SORTING,
    pageSize: NOTICES_PAGE_SIZE,
    fetchPage: async ({ cursor, pageSize, ordering, search, filters }) => {
      const page = await Services.notices.listNotices({
        cursor,
        pageSize,
        ordering,
        search: search || undefined,
        status: noticeStatusFilter(filters.status),
        noticeType: noticeTypeFilter(filters.notice_type),
        requiresAcknowledgment: acknowledgmentFilter(filters.acknowledgment),
      });
      // A portal-shaped row never renders as staff data.
      return { ...page, items: page.items.filter(isStaffNotice) };
    },
  });

  const close = (open: boolean) => {
    if (!open) setTarget(null);
  };
  const action = target?.action;

  return (
    <>
      <CursorDataGridCard
        list={list}
        table={table}
        caption={t("list.caption")}
        paginationLabel={t("list.pagination")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <NoticeFilters
            searchInput={state.searchInput}
            onSearchInputChange={state.setSearchInput}
            values={state.filters}
            onChange={state.setFilters}
          />
        }
        onRowClick={(notice) => {
          setParams({ [DETAIL_PARAM]: notice.id });
        }}
        emptyState={
          <EmptyState
            icon={ScrollText}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      <NoticeDetailSheet
        noticeId={openId}
        onClose={() => {
          setParams({ [DETAIL_PARAM]: null });
        }}
        onAction={onAction}
      />
      {target && action === "edit" && (
        <NoticeFormDialog open onOpenChange={close} record={target.notice} />
      )}
      {target && action !== undefined && action !== "edit" && (
        <NoticeActionDialog open onOpenChange={close} notice={target.notice} action={action} />
      )}
    </>
  );
}

/**
 * `/communication/notices`: the staff notices, newest first, searchable and filtered by status,
 * type and acknowledgment, all held in the URL. A row opens its sheet (`?id=`) with the
 * lifecycle. A viewer who holds `communication.notice.publish` and not `.create` opens on the
 * notices waiting for approval, so the list waits for the viewer's permissions.
 */
export function NoticeDirectoryTable() {
  const { data: user } = useCurrentUser();
  if (!user) return <Skeleton className="h-64 w-full" />;
  const approverQueue =
    hasPermission(user, "communication.notice.publish") &&
    !hasPermission(user, "communication.notice.create");
  return <NoticeList approverQueue={approverQueue} />;
}
