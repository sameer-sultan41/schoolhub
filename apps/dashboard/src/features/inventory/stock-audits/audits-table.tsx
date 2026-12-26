"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { ClipboardCheck } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { STOCK_AUDIT_STATUS_LABEL_KEY } from "@/features/inventory/inventory-labels";
import { CampusFilter } from "@/features/inventory/shared/campus-filter";
import { EnumFilter } from "@/features/inventory/shared/enum-filter";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import {
  Services,
  type InventoryStockAuditQuery,
  type InventoryStockAuditRecord,
} from "@/services";
import {
  STOCK_AUDIT_STATUSES,
  STOCK_AUDITS_ACTIONS_COLUMN_ID,
  STOCK_AUDITS_DEFAULT_SORTING,
  STOCK_AUDITS_RESOURCE,
  STOCK_AUDITS_SORT_FIELD,
  STOCK_AUDITS_SORTABLE_IDS,
  STOCK_AUDITS_URL_FILTERS,
} from "@/services/modules/inventory/stock-audits/stock-audits-constant";
import { toAuditFilterQuery } from "@/services/modules/inventory/stock-audits/stock-audits-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useAuditColumns } from "./audit-columns";

/** `/inventory/stock-counts`: every stock count of the campuses in reach, newest first. */
export function AuditsTable() {
  const t = useTranslations("inventory");
  const columns = useAuditColumns();
  const list = usePagedList<
    InventoryStockAuditRecord,
    "status" | "campus",
    InventoryStockAuditQuery
  >({
    queryModule: INVENTORY_QUERY_MODULE,
    resource: STOCK_AUDITS_RESOURCE,
    columns,
    urlFilters: STOCK_AUDITS_URL_FILTERS,
    sortField: STOCK_AUDITS_SORT_FIELD,
    sortableIds: STOCK_AUDITS_SORTABLE_IDS,
    defaultSorting: STOCK_AUDITS_DEFAULT_SORTING,
    actionsColumnId: STOCK_AUDITS_ACTIONS_COLUMN_ID,
    showActions: false,
    toFilterQuery: toAuditFilterQuery,
    fetchPage: Services.inventoryStockAudits.fetchAuditPage,
  });
  const { filters, setFilters } = list;
  const hasActiveFilter = filters.status !== FILTER_ALL || filters.campus !== "";

  return (
    <PagedGridCard
      table={list.table}
      query={list.query}
      totalCount={list.totalCount}
      isStalePage={list.isStalePage}
      caption={t("stockAudits.title")}
      loadErrorMessage={t("stockAudits.list.loadError")}
      filters={
        <>
          <EnumFilter
            label={t("stockAudits.filters.status")}
            allLabel={t("stockAudits.filters.allStatuses")}
            value={filters.status}
            values={STOCK_AUDIT_STATUSES}
            labelOf={(status) => enumLabel(t, STOCK_AUDIT_STATUS_LABEL_KEY, status)}
            onChange={(status) => {
              setFilters({ status });
            }}
          />
          <CampusFilter
            value={filters.campus}
            onChange={(campus) => {
              setFilters({ campus });
            }}
          />
        </>
      }
      emptyState={
        <EmptyState
          icon={ClipboardCheck}
          title={t(`stockAudits.list.${hasActiveFilter ? "noMatches" : "emptyTitle"}`)}
          description={t(
            `stockAudits.list.${hasActiveFilter ? "noMatchesDescription" : "emptyDescription"}`,
          )}
        />
      }
    />
  );
}
