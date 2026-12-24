"use client";

import { useCallback, useState } from "react";
import { useTranslations } from "next-intl";
import { Button, EmptyState } from "@schoolhub/ui";
import { Scale, X } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { SearchInput } from "@/components/search-input";
import {
  ADJUSTMENT_KIND_LABEL_KEY,
  ADJUSTMENT_STATUS_LABEL_KEY,
} from "@/features/inventory/inventory-labels";
import { CampusFilter } from "@/features/inventory/shared/campus-filter";
import { EnumFilter } from "@/features/inventory/shared/enum-filter";
import { NoteDialog } from "@/features/inventory/shared/note-dialog";
import { useCurrentUser } from "@/hooks/use-current-user";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { hasPermission } from "@/lib/permissions";
import { Services, type StockAdjustmentQuery, type StockAdjustmentRecord } from "@/services";
import {
  ADJUSTMENT_KINDS,
  ADJUSTMENT_NOTE_MAX,
  ADJUSTMENT_STATUSES,
  ADJUSTMENTS_ACTIONS_COLUMN_ID,
  ADJUSTMENTS_DEFAULT_SORTING,
  ADJUSTMENTS_SORT_FIELD,
  ADJUSTMENTS_SORTABLE_IDS,
  ADJUSTMENTS_URL_FILTERS,
  STOCK_ADJUSTMENTS_RESOURCE,
} from "@/services/modules/inventory/stock-adjustments/stock-adjustments-constant";
import { toAdjustmentFilterQuery } from "@/services/modules/inventory/stock-adjustments/stock-adjustments-helper";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { useAdjustmentColumns } from "./adjustment-columns";
import { ReviewAdjustmentDialog } from "./review-adjustment-dialog";

/** `/inventory/adjustments`: every adjustment and write-off in the viewer's reach. `audit` in the
 * URL narrows it to the differences of one stock count. */
export function AdjustmentsTable() {
  const t = useTranslations("inventory");
  const { data: user } = useCurrentUser();
  const [reviewing, setReviewing] = useState<StockAdjustmentRecord | null>(null);
  const [rejecting, setRejecting] = useState<StockAdjustmentRecord | null>(null);

  const onOpen = useCallback((adjustment: StockAdjustmentRecord) => {
    setReviewing(adjustment);
  }, []);
  const columns = useAdjustmentColumns({
    canApprove: hasPermission(user, "inventory.stock-adjustment.approve"),
    userId: user?.id,
    onOpen,
  });

  const list = usePagedList<
    StockAdjustmentRecord,
    keyof typeof ADJUSTMENTS_URL_FILTERS,
    StockAdjustmentQuery
  >({
    queryModule: INVENTORY_QUERY_MODULE,
    resource: STOCK_ADJUSTMENTS_RESOURCE,
    columns,
    urlFilters: ADJUSTMENTS_URL_FILTERS,
    sortField: ADJUSTMENTS_SORT_FIELD,
    sortableIds: ADJUSTMENTS_SORTABLE_IDS,
    defaultSorting: ADJUSTMENTS_DEFAULT_SORTING,
    actionsColumnId: ADJUSTMENTS_ACTIONS_COLUMN_ID,
    showActions: true,
    toFilterQuery: toAdjustmentFilterQuery,
    fetchPage: Services.stockAdjustments.fetchAdjustmentPage,
  });
  const { filters, setFilters } = list;
  const hasActiveFilter =
    list.search !== "" ||
    filters.status !== FILTER_ALL ||
    filters.kind !== FILTER_ALL ||
    filters.campus !== "" ||
    filters.audit !== "";

  return (
    <>
      <PagedGridCard
        table={list.table}
        query={list.query}
        totalCount={list.totalCount}
        isStalePage={list.isStalePage}
        caption={t("stockAdjustments.title")}
        loadErrorMessage={t("stockAdjustments.list.loadError")}
        filters={
          <>
            <SearchInput
              value={list.searchInput}
              onChange={list.setSearchInput}
              ariaLabel={t("stockAdjustments.filters.search")}
              placeholder={t("stockAdjustments.filters.searchPlaceholder")}
              clearLabel={t("stockAdjustments.filters.clearSearch")}
            />
            <EnumFilter
              label={t("stockAdjustments.filters.status")}
              allLabel={t("stockAdjustments.filters.allStatuses")}
              value={filters.status}
              values={ADJUSTMENT_STATUSES}
              labelOf={(status) => enumLabel(t, ADJUSTMENT_STATUS_LABEL_KEY, status)}
              onChange={(status) => {
                setFilters({ status });
              }}
            />
            <EnumFilter
              label={t("stockAdjustments.filters.kind")}
              allLabel={t("stockAdjustments.filters.allKinds")}
              value={filters.kind}
              values={ADJUSTMENT_KINDS}
              labelOf={(kind) => enumLabel(t, ADJUSTMENT_KIND_LABEL_KEY, kind)}
              onChange={(kind) => {
                setFilters({ kind });
              }}
            />
            <CampusFilter
              value={filters.campus}
              onChange={(campus) => {
                setFilters({ campus });
              }}
            />
            {filters.audit !== "" && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setFilters({ audit: "" });
                }}
              >
                {t("stockAdjustments.filters.clearAudit")}
                <X aria-hidden="true" />
              </Button>
            )}
          </>
        }
        emptyState={
          <EmptyState
            icon={Scale}
            title={t(`stockAdjustments.list.${hasActiveFilter ? "noMatches" : "emptyTitle"}`)}
            description={t(
              `stockAdjustments.list.${hasActiveFilter ? "noMatchesDescription" : "emptyDescription"}`,
            )}
          />
        }
      />
      {reviewing && (
        <ReviewAdjustmentDialog
          adjustment={reviewing}
          onOpenChange={(open) => {
            if (!open) setReviewing(null);
          }}
          onReject={() => {
            setRejecting(reviewing);
            setReviewing(null);
          }}
        />
      )}
      {rejecting && (
        <NoteDialog
          onOpenChange={(open) => {
            if (!open) setRejecting(null);
          }}
          title={t("stockAdjustments.reject.title", { name: rejecting.stock_item_name })}
          intro={t("stockAdjustments.reject.intro")}
          reasonLabel={t("stockAdjustments.reject.note")}
          reasonMax={ADJUSTMENT_NOTE_MAX}
          submitLabel={t("stockAdjustments.reject.submit")}
          doneMessage={t("stockAdjustments.reject.done")}
          action={(note) => Services.stockAdjustments.rejectAdjustment(rejecting.id, note)}
        />
      )}
    </>
  );
}
