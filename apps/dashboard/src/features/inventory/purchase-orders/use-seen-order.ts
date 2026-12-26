"use client";

import { useState } from "react";
import { useQuery } from "@tanstack/react-query";

import { isAwaitingRead, useRefusedVersion } from "@/features/inventory/shared/use-refused-version";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { queryKeys } from "@/lib/query-client";
import { Services, type PurchaseOrderRecord } from "@/services";
import { PURCHASE_ORDERS_RESOURCE } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/**
 * The order as a dialog showed it when it opened, which is the version its action names. A refetch
 * behind the dialog does not replace it, only the read after a refusal of that version does
 * (ADR-0051). `live` is the page's order.
 */
export function useSeenOrder(live: PurchaseOrderRecord) {
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const [seen, setSeen] = useState(live);
  const { refused, noteFailure } = useRefusedVersion();
  // The page's own read of the order: it says here whether the read after a refusal failed.
  const query = useQuery({
    queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, PURCHASE_ORDERS_RESOURCE, live.id),
    queryFn: () => Services.purchaseOrders.fetchPurchaseOrder(live.id),
    refetchOnMount: false,
  });
  if (seen.updated_at === refused && live.updated_at !== refused) setSeen(live);

  return {
    seen,
    wasRefused: refused !== null,
    isReading: isAwaitingRead(refused, live.updated_at, query),
    query,
    onError: (error: unknown) => {
      noteFailure(error, seen.updated_at);
      // The step may have been taken, or refused for a status this page does not show yet.
      invalidateInventory();
    },
  };
}
