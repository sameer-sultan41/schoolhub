"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { queryKeys } from "@/lib/query-client";
import { ApiError } from "@/services";
import { INVENTORY_QUERY_MODULE } from "@/services/shared/inventory";

/** Whether the server may have moved the stock although no answer says so. */
function isOutcomeUnknown(error: unknown): boolean {
  return !(error instanceof ApiError) || error.status === 0 || error.isServerError;
}

/**
 * What is known of a stock movement sent from a dialog. While the outcome is unknown, `limit` stays
 * the balance the first attempt was checked against, so that a refetch cannot block the retry that
 * would tell. Leaving that state, by an answer, an edit or closing the dialog, re-reads the
 * inventory, so that a movement that did post is seen before another is made.
 */
export function useMoveOutcome(balance: string) {
  const queryClient = useQueryClient();
  const [heldBalance, setHeldBalance] = useState<string | null>(null);
  const limit = heldBalance ?? balance;
  const sentLimit = useRef(limit);
  const isUnknown = useRef(false);
  const isMounted = useRef(false);
  const isEditedSinceSent = useRef(false);

  const refresh = useCallback(() => {
    isUnknown.current = false;
    void queryClient.invalidateQueries({ queryKey: queryKeys.module(INVENTORY_QUERY_MODULE) });
  }, [queryClient]);

  useEffect(() => {
    isMounted.current = true;
    return () => {
      isMounted.current = false;
      if (isUnknown.current) refresh();
    };
  }, [refresh]);

  /** Call as an attempt is sent: its balance may be refetched before it fails. */
  const markSent = () => {
    sentLimit.current = limit;
    isEditedSinceSent.current = false;
  };
  const settle = useCallback(() => {
    setHeldBalance(null);
    refresh();
  }, [refresh]);
  const markFailed = (error: unknown) => {
    if (isOutcomeUnknown(error)) {
      // Closed or edited while the request was out: that movement can no longer be retried.
      if (!isMounted.current || isEditedSinceSent.current) {
        settle();
        return;
      }
      isUnknown.current = true;
      setHeldBalance(sentLimit.current);
    } else if (error instanceof ApiError && error.isValidation) {
      settle();
    }
  };
  /** Call when the form changes: the next attempt is another movement. */
  const markEdited = useCallback(() => {
    isEditedSinceSent.current = true;
    if (isUnknown.current) settle();
  }, [settle]);

  return { limit, markSent, markFailed, markEdited, settle };
}

export type MoveOutcome = ReturnType<typeof useMoveOutcome>;
