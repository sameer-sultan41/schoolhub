"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { Ban, Check, ClipboardList, Eye, PackageCheck } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { RowIconButton } from "@/features/admissions/row-icon-button";
import { CampusFilter } from "@/features/inventory/shared/campus-filter";
import { NoteDialog } from "@/features/inventory/shared/note-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { hasPermission } from "@/lib/permissions";
import { Services, type StockRequestQuery, type StockRequestRecord } from "@/services";
import {
  STOCK_REQUEST_NOTE_MAX,
  STOCK_REQUESTS_ACTIONS_COLUMN_ID,
  STOCK_REQUESTS_DEFAULT_SORTING,
  STOCK_REQUESTS_RESOURCE,
  STOCK_REQUESTS_SORT_FIELD,
  STOCK_REQUESTS_SORTABLE_IDS,
  STOCK_REQUESTS_URL_FILTERS,
} from "@/services/modules/inventory/stock-requests/stock-requests-constant";
import {
  isRequestActionAllowed,
  requestStatusFilter,
} from "@/services/modules/inventory/stock-requests/stock-requests-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { IssueRequestDialog } from "./issue-request-dialog";
import { useRequestColumns } from "./request-columns";
import { RequestConfirmDialog } from "./request-confirm-dialog";
import { RequestDetailSheet } from "./request-detail-sheet";
import { RequestStatusFilter } from "./request-status-filter";
import { useIsOwnRequest, useNeedsApproval } from "./use-request-rules";

interface OpenDialog {
  kind: "view" | "approve" | "reject" | "issue";
  request: StockRequestRecord;
}

const toFilterQuery = (filters: Record<"status" | "campus", string>) => ({
  status: requestStatusFilter(filters.status),
  campusId: filters.campus || undefined,
});

/** `/inventory/requests`: everyone's requests in the viewer's reach. An approver decides those of
 * others; a keeper issues what is owed, in parts if need be. */
export function RequestsTable() {
  const t = useTranslations("inventory.stockRequests");
  const { data: user } = useCurrentUser();
  const canApprove = hasPermission(user, "inventory.stock-request.approve");
  const canIssue = hasPermission(user, "inventory.stock-request.fulfil");
  const needsApproval = useNeedsApproval();
  const isOwn = useIsOwnRequest(canApprove);
  const [dialog, setDialog] = useState<OpenDialog | null>(null);
  const onOpenChange = (open: boolean) => {
    if (!open) setDialog(null);
  };

  const renderActions = useCallback(
    (request: StockRequestRecord) => {
      const name = request.requested_by_staff_name;
      const open = (kind: OpenDialog["kind"]) => () => {
        setDialog({ kind, request });
      };
      const canDecide = canApprove && isRequestActionAllowed(request, "decide") && !isOwn(request);
      return (
        <>
          <RowIconButton label={t("actions.view", { name })} icon={Eye} onClick={open("view")} />
          {canDecide && (
            <>
              <RowIconButton
                label={t("actions.approve", { name })}
                icon={Check}
                onClick={open("approve")}
              />
              <RowIconButton
                label={t("actions.reject", { name })}
                icon={Ban}
                onClick={open("reject")}
              />
            </>
          )}
          {canIssue && isRequestActionAllowed(request, "issue", { needsApproval }) && (
            <RowIconButton
              label={t("actions.issue", { name })}
              icon={PackageCheck}
              onClick={open("issue")}
            />
          )}
        </>
      );
    },
    [t, canApprove, canIssue, needsApproval, isOwn],
  );
  const columns = useRequestColumns({ showRequester: true, renderActions });

  const list = usePagedList<StockRequestRecord, "status" | "campus", StockRequestQuery>({
    queryModule: INVENTORY_QUERY_MODULE,
    resource: STOCK_REQUESTS_RESOURCE,
    columns,
    urlFilters: STOCK_REQUESTS_URL_FILTERS,
    sortField: STOCK_REQUESTS_SORT_FIELD,
    sortableIds: STOCK_REQUESTS_SORTABLE_IDS,
    defaultSorting: STOCK_REQUESTS_DEFAULT_SORTING,
    actionsColumnId: STOCK_REQUESTS_ACTIONS_COLUMN_ID,
    showActions: true,
    toFilterQuery,
    fetchPage: Services.stockRequests.fetchRequestPage,
  });
  const hasActiveFilter = list.filters.status !== FILTER_ALL || list.filters.campus !== "";

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("list.caption")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <>
            <RequestStatusFilter
              value={list.filters.status}
              onChange={(status) => {
                list.setFilters({ status });
              }}
            />
            <CampusFilter
              value={list.filters.campus}
              onChange={(campus) => {
                list.setFilters({ campus });
              }}
            />
          </>
        }
        emptyState={
          <EmptyState
            icon={ClipboardList}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      {dialog?.kind === "view" && (
        <RequestDetailSheet request={dialog.request} onOpenChange={onOpenChange} />
      )}
      {dialog?.kind === "approve" && (
        <RequestConfirmDialog
          action="approve"
          request={dialog.request}
          onOpenChange={onOpenChange}
        />
      )}
      {dialog?.kind === "reject" && (
        <NoteDialog
          onOpenChange={onOpenChange}
          title={t("reject.title", { name: dialog.request.requested_by_staff_name })}
          intro={t("reject.intro")}
          reasonLabel={t("reject.note")}
          reasonMax={STOCK_REQUEST_NOTE_MAX}
          submitLabel={t("reject.submit")}
          doneMessage={t("reject.done")}
          action={(note) => Services.stockRequests.rejectRequest(dialog.request.id, note)}
        />
      )}
      {dialog?.kind === "issue" && (
        <IssueRequestDialog request={dialog.request} onOpenChange={onOpenChange} />
      )}
    </>
  );
}
