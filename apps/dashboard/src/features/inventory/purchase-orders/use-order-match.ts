"use client";

import { useQuery } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { PURCHASE_ORDER_MATCH_RESOURCE } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** What the order asked for, received and was billed, as the server adds it up. */
export function useOrderMatch(orderId: string) {
  return useQuery({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, PURCHASE_ORDER_MATCH_RESOURCE, orderId),
    queryFn: () => Services.purchaseOrders.fetchPurchaseOrderMatch(orderId),
  });
}
