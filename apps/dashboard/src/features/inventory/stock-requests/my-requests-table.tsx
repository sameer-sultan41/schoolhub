"use client";

import { useCallback, useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { Ban, ClipboardList, Eye } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { RowIconButton } from "@/features/admissions/row-icon-button";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { formatDate } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { Services, type StockRequestQuery, type StockRequestRecord } from "@/services";
import {
  MY_STOCK_REQUESTS_RESOURCE,
  MY_STOCK_REQUESTS_URL_FILTERS,
  STOCK_REQUESTS_ACTIONS_COLUMN_ID,
  STOCK_REQUESTS_DEFAULT_SORTING,
  STOCK_REQUESTS_SORT_FIELD,
  STOCK_REQUESTS_SORTABLE_IDS,
} from "@/services/modules/inventory/stock-requests/stock-requests-constant";
import {
  isRequestActionAllowed,
  requestStatusFilter,
} from "@/services/modules/inventory/stock-requests/stock-requests-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useRequestColumns } from "./request-columns";
import { RequestConfirmDialog } from "./request-confirm-dialog";
import { RequestDetailSheet } from "./request-detail-sheet";
import { RequestStatusFilter } from "./request-status-filter";

/** The endpoint also serves a keeper's and an approver's rows; this list is the caller's own. */
const toFilterQuery = (filters: Record<"status", string>) => ({
  status: requestStatusFilter(filters.status),
  mine: true,
});

/** `/inventory/my-requests`: what the viewer asked for and how far it is, with a cancel until the
 * first item is handed over. */
export function MyRequestsTable() {
  const t = useTranslations("inventory.stockRequests");
  const locale = useLocale();
  const { data: user } = useCurrentUser();
  const canCancel = hasPermission(user, "inventory.stock-request.create");
  const [dialog, setDialog] = useState<{
    kind: "view" | "cancel";
    request: StockRequestRecord;
  } | null>(null);
  const onOpenChange = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const renderActions = useCallback(
    (request: StockRequestRecord) => {
      const date = formatDate(request.created_at, locale);
      return (
        <>
          <RowIconButton
            label={t("actions.viewMine", { date })}
            icon={Eye}
            onClick={() => {
              setDialog({ kind: "view", request });
            }}
          />
          {canCancel && isRequestActionAllowed(request, "cancel") && (
            <RowIconButton
              label={t("actions.cancelMine", { date })}
              icon={Ban}
              onClick={() => {
                setDialog({ kind: "cancel", request });
              }}
            />
          )}
        </>
      );
    },
    [t, locale, canCancel],
  );
  const columns = useRequestColumns({ showRequester: false, renderActions });

  const list = usePagedList<StockRequestRecord, "status", StockRequestQuery>({
    queryModule: INVENTORY_QUERY_MODULE,
    resource: MY_STOCK_REQUESTS_RESOURCE,
    columns,
    urlFilters: MY_STOCK_REQUESTS_URL_FILTERS,
    sortField: STOCK_REQUESTS_SORT_FIELD,
    sortableIds: STOCK_REQUESTS_SORTABLE_IDS,
    defaultSorting: STOCK_REQUESTS_DEFAULT_SORTING,
    actionsColumnId: STOCK_REQUESTS_ACTIONS_COLUMN_ID,
    showActions: true,
    toFilterQuery,
    fetchPage: Services.stockRequests.fetchRequestPage,
  });
  const hasActiveFilter = list.filters.status !== FILTER_ALL;

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("mine.title")}
        loadErrorMessage={t("mine.loadError")}
        filters={
          <RequestStatusFilter
            value={list.filters.status}
            onChange={(status) => {
              list.setFilters({ status });
            }}
          />
        }
        emptyState={
          <EmptyState
            icon={ClipboardList}
            title={t(hasActiveFilter ? "list.noMatches" : "mine.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "mine.emptyDescription")}
          />
        }
      />
      {dialog?.kind === "view" && (
        <RequestDetailSheet request={dialog.request} onOpenChange={onOpenChange} />
      )}
      {dialog?.kind === "cancel" && (
        <RequestConfirmDialog
          action="cancel"
          request={dialog.request}
          onOpenChange={onOpenChange}
        />
      )}
    </>
  );
}
