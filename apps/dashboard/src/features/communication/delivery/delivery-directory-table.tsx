"use client";

import { useQuery } from "@tanstack/react-query";
import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { Send } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { CursorDataGridCard } from "@/components/cursor-data-grid-card";
import { useCollectionList } from "@/hooks/use-collection-list";
import { useCurrentUser } from "@/hooks/use-current-user";
import { useUrlParams } from "@/hooks/use-url-params";
import { isUuid } from "@/lib/helpers";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import {
  DELIVERY_LOGS_DEFAULT_SORTING,
  DELIVERY_LOGS_LIST_RESOURCE,
  DELIVERY_LOGS_PAGE_SIZE,
  DELIVERY_LOGS_QUERY_MODULE,
  DELIVERY_LOGS_SORT_FIELD,
  DELIVERY_SUMMARY_RESOURCE,
  DELIVERY_URL_FILTERS,
} from "@/services/modules/delivery-logs/delivery-logs-constant";
import { toDeliveryFilters } from "@/services/modules/delivery-logs/delivery-logs-helper";
import {
  NOTIFICATION_TEMPLATES_QUERY_MODULE,
  PLATFORM_TEMPLATES_RESOURCE,
} from "@/services/modules/notification-templates/notification-templates-constant";

import { useDeliveryColumns } from "./delivery-columns";
import { DeliveryDetailSheet } from "./delivery-detail-sheet";
import { DeliveryFilters } from "./delivery-filters";
import { DeliverySummary } from "./delivery-summary";

/** The query-string key of the delivery whose sheet is open (ADR-0024). */
const DETAIL_PARAM = "id";

/**
 * `/communication/delivery-logs`: every delivery attempt, newest first, read-only, filtered by
 * channel, status, provider, template and day range (all in the URL), with counts by status over
 * the same filters. A row opens its sheet (`?id=`); there is no export (G9).
 */
export function DeliveryDirectoryTable() {
  const t = useTranslations("communication.delivery");
  const { data: user } = useCurrentUser();
  const { searchParams, setParams } = useUrlParams();
  const rawId = searchParams.get(DETAIL_PARAM) ?? "";
  const openId = isUuid(rawId) ? rawId : "";

  const columns = useDeliveryColumns();
  const { list, table, state, hasActiveFilter } = useCollectionList({
    columns,
    queryModule: DELIVERY_LOGS_QUERY_MODULE,
    listResource: DELIVERY_LOGS_LIST_RESOURCE,
    urlFilters: DELIVERY_URL_FILTERS,
    sortField: DELIVERY_LOGS_SORT_FIELD,
    defaultSorting: DELIVERY_LOGS_DEFAULT_SORTING,
    pageSize: DELIVERY_LOGS_PAGE_SIZE,
    fetchPage: ({ cursor, pageSize, ordering, filters }) =>
      Services.deliveryLogs.listDeliveryLogs({
        ...toDeliveryFilters(filters),
        cursor,
        pageSize,
        ordering,
      }),
  });
  const filters = toDeliveryFilters(state.filters);

  // The filter options: every registered template code, and the providers used so far.
  // The codes come from `:defaults`, which needs `communication.template.view` (L55).
  const canReadTemplates = hasPermission(user, "communication.template.view");
  const templates = useQuery({
    queryKey: queryKeys.list(NOTIFICATION_TEMPLATES_QUERY_MODULE, PLATFORM_TEMPLATES_RESOURCE, {}),
    queryFn: () => Services.notificationTemplates.listPlatformTemplates(),
    enabled: canReadTemplates,
  });
  const providers = useQuery({
    queryKey: queryKeys.list(DELIVERY_LOGS_QUERY_MODULE, DELIVERY_SUMMARY_RESOURCE, {
      groupBy: "provider",
    }),
    queryFn: () => Services.deliveryLogs.fetchDeliverySummary({}, "provider"),
  });
  const templateCodes = [...new Set((templates.data ?? []).map((template) => template.code))];
  const providerNames = (providers.data ?? [])
    .map((row) => row.group)
    .filter((group) => typeof group === "string" && group !== "");

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summaryText")} />
      </Toolbar>
      <div className="pb-4">
        <DeliverySummary filters={filters} />
      </div>
      <CursorDataGridCard
        list={list}
        table={table}
        caption={t("list.caption")}
        paginationLabel={t("list.pagination")}
        loadErrorMessage={t("list.loadError")}
        filters={
          <DeliveryFilters
            values={state.filters}
            onChange={state.setFilters}
            templateCodes={canReadTemplates ? templateCodes : undefined}
            providers={providerNames}
          />
        }
        onRowClick={(row) => {
          setParams({ [DETAIL_PARAM]: row.id });
        }}
        emptyState={
          <EmptyState
            icon={Send}
            title={t(hasActiveFilter ? "list.noMatches" : "list.emptyTitle")}
            description={t(hasActiveFilter ? "list.noMatchesDescription" : "list.emptyDescription")}
          />
        }
      />
      <DeliveryDetailSheet
        deliveryId={openId}
        onClose={() => {
          setParams({ [DETAIL_PARAM]: null });
        }}
        onShowNotification={(notificationId) => {
          setParams({ [DETAIL_PARAM]: null });
          state.setFilters({ notification_id: notificationId });
        }}
      />
    </>
  );
}
