"use client";

import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { isAttemptRefused, isOutcomeUnknown } from "@/features/inventory/shared/outcome-unknown";
import { useInvalidateModule } from "@/hooks/use-invalidate-module";
import { HTTP_STATUS_CONFLICT } from "@/lib/constants";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { PURCHASE_ORDERS_RESOURCE } from "@/services/modules/inventory/purchase-orders/purchase-orders-constant";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/**
 * What is known of the deliveries sent from one order's page. It lives above the receive dialog, so
 * that closing the dialog does not forget a delivery whose answer was lost: until the order was
 * read again, no other delivery may be sent, or the same goods could be recorded twice.
 */
export function useReceiveOutcome(orderId: string) {
  const queryClient = useQueryClient();
  const invalidateInventory = useInvalidateModule(INVENTORY_QUERY_MODULE);
  const [attempt, setAttempt] = useState<"settled" | "pending" | "unknown">("settled");
  const [orderRead, setOrderRead] = useState<"current" | "reading" | "failed">("current");
  /** Whether the last attempt is one of those that may have been recorded. */
  const [canRetry, setCanRetry] = useState(false);
  const [recordedCount, setRecordedCount] = useState(0);
  /** The version of the order that the read after the last recorded delivery brought. */
  const [recordedVersion, setRecordedVersion] = useState<string | null>(null);
  const awaitsRecordedRead = useRef(false);
  const sentKey = useRef("");
  /** The latest read of the order; an earlier one that ends later says nothing. */
  const lastRead = useRef(0);
  /** The idempotency keys of the attempts that may have been recorded. */
  const unknownKeys = useRef(new Set<string>());

  /** Refreshes the inventory, and says whether the order itself could be read. */
  const readOrder = async () => {
    lastRead.current += 1;
    const read = lastRead.current;
    setOrderRead("reading");
    invalidateInventory();
    try {
      const order = await queryClient.fetchQuery({
        queryKey: queryKeys.detail(INVENTORY_QUERY_MODULE, PURCHASE_ORDERS_RESOURCE, orderId),
        queryFn: () => Services.purchaseOrders.fetchPurchaseOrder(orderId),
      });
      if (read !== lastRead.current) return;
      setOrderRead("current");
      if (awaitsRecordedRead.current) setRecordedVersion(order.updated_at);
      awaitsRecordedRead.current = false;
    } catch {
      if (read === lastRead.current) setOrderRead("failed");
    }
  };

  const markSent = (key: string) => {
    sentKey.current = key;
    setAttempt("pending");
  };
  const markRecorded = () => {
    unknownKeys.current.clear();
    setRecordedCount((count) => count + 1);
    awaitsRecordedRead.current = true;
    setAttempt("settled");
    void readOrder();
  };
  const markFailed = (error: unknown) => {
    if (isOutcomeUnknown(error)) {
      unknownKeys.current.add(sentKey.current);
    } else if (error instanceof ApiError && error.status === HTTP_STATUS_CONFLICT) {
      // The order has changed, so an earlier send is either in it by now or will be refused too.
      unknownKeys.current.clear();
    } else if (isAttemptRefused(error)) {
      // A key that was recorded is answered with its receipt, so a refusal means it was not.
      unknownKeys.current.delete(sentKey.current);
    }
    setCanRetry(unknownKeys.current.has(sentKey.current));
    setAttempt(unknownKeys.current.size > 0 ? "unknown" : "settled");
    void readOrder();
  };

  return {
    attempt,
    canRetry,
    orderRead,
    recordedCount,
    recordedVersion,
    readOrder,
    markSent,
    markRecorded,
    markFailed,
  };
}

export type ReceiveOutcome = ReturnType<typeof useReceiveOutcome>;
