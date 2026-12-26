"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { ClipboardCheck, ShoppingCart } from "lucide-react";

import { PagedGridCard } from "@/components/paged-grid-card";
import { usePagedList } from "@/hooks/use-paged-list";
import { FILTER_ALL } from "@/lib/constants";
import {
  Services,
  type PurchaseOrderListRecord,
  type PurchaseOrderQuery,
  type PurchaseOrderStatus,
} from "@/services";
import {
  PURCHASE_ORDER_PENDING,
  PURCHASE_ORDERS_ACTIONS_COLUMN_ID,
  PURCHASE_ORDERS_DEFAULT_SORTING,
  PURCHASE_ORDERS_RESOURCE,
  PURCHASE_ORDERS_SORT_FIELD,
  PURCHASE_ORDERS_SORTABLE_IDS,
  PURCHASE_ORDERS_URL_FILTERS,
} from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";
import { usePurchaseOrderColumns } from "./purchase-order-columns";
import { PurchaseOrderFilters } from "./purchase-order-filters";

export interface PurchaseOrdersTableProps {
  /** Lists only the orders waiting for a decision, whatever status the URL names. */
  isApprovalQueue?: boolean;
}

/** The purchase orders, or the ones to decide on; server paginated, sorted and searched, the view
 * state in the URL. An order is changed on its own page. */
export function PurchaseOrdersTable({ isApprovalQueue = false }: PurchaseOrdersTableProps) {
  const t = useTranslations("inventory.purchaseOrders.list");
  const columns = usePurchaseOrderColumns();

  const statusOf = (filter: string) => {
    if (isApprovalQueue) return PURCHASE_ORDER_PENDING;
    return filter === FILTER_ALL ? undefined : (filter as PurchaseOrderStatus);
  };
  const list = usePagedList<
    PurchaseOrderListRecord,
    keyof typeof PURCHASE_ORDERS_URL_FILTERS,
    PurchaseOrderQuery
  >({
    queryModule: INVENTORY_QUERY_MODULE,
    resource: PURCHASE_ORDERS_RESOURCE,
    columns,
    urlFilters: PURCHASE_ORDERS_URL_FILTERS,
    sortField: PURCHASE_ORDERS_SORT_FIELD,
    sortableIds: PURCHASE_ORDERS_SORTABLE_IDS,
    defaultSorting: PURCHASE_ORDERS_DEFAULT_SORTING,
    actionsColumnId: PURCHASE_ORDERS_ACTIONS_COLUMN_ID,
    showActions: false,
    toFilterQuery: (filters) => ({
      status: statusOf(filters.status),
      supplierId: filters.supplier || undefined,
      campusId: filters.campus || undefined,
    }),
    fetchPage: (query) => Services.purchaseOrders.fetchPurchaseOrderPage(query),
  });

  const { filters, search } = list;
  const hasActiveFilter =
    search !== "" ||
    filters.supplier !== "" ||
    filters.campus !== "" ||
    (!isApprovalQueue && filters.status !== FILTER_ALL);
  const empty = isApprovalQueue
    ? ({
        icon: ClipboardCheck,
        title: "nothingWaiting",
        text: "nothingWaitingDescription",
      } as const)
    : ({ icon: ShoppingCart, title: "emptyTitle", text: "emptyDescription" } as const);

  return (
    <PagedGridCard
      table={list.table}
      query={list.query}
      totalCount={list.totalCount}
      isStalePage={list.isStalePage}
      caption={t("caption")}
      loadErrorMessage={t("loadError")}
      filters={
        <PurchaseOrderFilters
          searchInput={list.searchInput}
          onSearchInputChange={list.setSearchInput}
          filters={filters}
          onChange={list.setFilters}
          showStatus={!isApprovalQueue}
        />
      }
      emptyState={
        <EmptyState
          icon={empty.icon}
          title={t(hasActiveFilter ? "noMatches" : empty.title)}
          description={t(hasActiveFilter ? "noMatchesDescription" : empty.text)}
        />
      }
    />
  );
}
