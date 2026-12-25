"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { ClipboardCheck } from "lucide-react";

import { FilterSelect } from "@/components/filter-select";
import { PagedGridCard } from "@/components/paged-grid-card";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { Services, type StockAuditQuery, type StockAuditRecord } from "@/services";
import {
  STOCK_AUDIT_STATUSES,
  STOCK_AUDITS_ACTIONS_COLUMN_ID,
  STOCK_AUDITS_DEFAULT_SORTING,
  STOCK_AUDITS_RESOURCE,
  STOCK_AUDITS_SORT_FIELD,
  STOCK_AUDITS_SORTABLE_IDS,
  STOCK_AUDITS_URL_FILTERS,
} from "@/services/modules/library/stock-audits/stock-audits-constant";
import { parseStockAuditStatus } from "@/services/modules/library/stock-audits/stock-audits-helper";
import { LIBRARY_QUERY_MODULE } from "@/services/shared/library";
import { useStockAuditColumns } from "./stock-audit-columns";
import { STOCK_AUDIT_STATUS_LABEL_KEY } from "./stock-audit-labels";
import { useAuditReferences } from "./use-audit-references";

type AuditFilter = "status" | "campus" | "category";

function toFilterQuery(filters: Record<AuditFilter, string>) {
  return {
    status: parseStockAuditStatus(filters.status),
    campusId: filters.campus || undefined,
    categoryId: filters.category || undefined,
  };
}

/** The stock audits, newest first, server paginated and filtered, with the view state in the URL.
 * An audit's own page is where it is scanned and closed. */
export function StockAuditsTable() {
  const t = useTranslations("library");
  const references = useAuditReferences();
  const columns = useStockAuditColumns();

  const list = usePagedList<StockAuditRecord, AuditFilter, StockAuditQuery>({
    queryModule: LIBRARY_QUERY_MODULE,
    resource: STOCK_AUDITS_RESOURCE,
    columns,
    urlFilters: STOCK_AUDITS_URL_FILTERS,
    sortField: STOCK_AUDITS_SORT_FIELD,
    sortableIds: STOCK_AUDITS_SORTABLE_IDS,
    defaultSorting: STOCK_AUDITS_DEFAULT_SORTING,
    actionsColumnId: STOCK_AUDITS_ACTIONS_COLUMN_ID,
    showActions: false,
    toFilterQuery,
    fetchPage: Services.stockAudits.fetchAuditPage,
  });
  const { filters, setFilters } = list;
  const hasActiveFilter =
    filters.status !== FILTER_ALL || filters.campus !== "" || filters.category !== "";

  return (
    <PagedGridCard
      table={list.table}
      query={list.query}
      totalCount={list.totalCount}
      isStalePage={list.isStalePage}
      caption={t("stockAudits.list.caption")}
      loadErrorMessage={t("stockAudits.list.loadError")}
      filters={
        <>
          <FilterSelect
            label={t("stockAudits.columns.status")}
            allLabel={t("stockAudits.filters.anyStatus")}
            value={filters.status === FILTER_ALL ? "" : filters.status}
            onChange={(status) => {
              setFilters({ status: status || FILTER_ALL });
            }}
            options={STOCK_AUDIT_STATUSES.map((status) => ({
              id: status,
              name: enumLabel(t, STOCK_AUDIT_STATUS_LABEL_KEY, status),
            }))}
          />
          <FilterSelect
            label={t("stockAudits.columns.campus")}
            allLabel={t("stockAudits.filters.anyCampus")}
            value={filters.campus}
            onChange={(campus) => {
              setFilters({ campus });
            }}
            options={references.campuses}
          />
          <FilterSelect
            label={t("stockAudits.columns.category")}
            allLabel={t("stockAudits.filters.anyCategory")}
            value={filters.category}
            onChange={(category) => {
              setFilters({ category });
            }}
            options={references.categories}
          />
        </>
      }
      emptyState={
        <EmptyState
          icon={ClipboardCheck}
          title={t(hasActiveFilter ? "list.noMatches" : "stockAudits.list.emptyTitle")}
          description={t(
            hasActiveFilter ? "list.noMatchesDescription" : "stockAudits.list.emptyDescription",
          )}
        />
      }
    />
  );
}
