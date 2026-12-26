"use client";

import { useState } from "react";
import { useQuery, type QueryKey } from "@tanstack/react-query";

import type { UnfinishedWork, YearEndReadiness } from "@/services";
import { isUnacknowledgedRefusal } from "@/services/shared/year-end-readiness";

export interface YearEndReadinessOptions {
  queryKey: QueryKey;
  load: () => Promise<YearEndReadiness>;
  /** False for a dialog whose action asks for nothing. */
  enabled: boolean;
}

export interface YearEndReadinessState {
  unfinished: readonly UnfinishedWork[];
  isLoading: boolean;
  loadError: unknown;
  retry: () => void;
  isAcknowledged: boolean;
  setAcknowledged: (acknowledged: boolean) => void;
  /** Nothing can be confirmed before the list is read, nor over it without the tick. */
  isConfirmDisabled: boolean;
  /** For the confirm's `onError`: work turned up after the list was read, so read it again. */
  onRefused: (error: unknown) => void;
}

/** Reads what is unfinished each time a year-end dialog opens, and holds the person's answer. */
export function useYearEndReadiness({
  queryKey,
  load,
  enabled,
}: YearEndReadinessOptions): YearEndReadinessState {
  const [isAcknowledged, setAcknowledged] = useState(false);
  const { data, error, isFetching, refetch } = useQuery({
    queryKey,
    queryFn: load,
    enabled,
    // An answer from an earlier opening would hide work that has turned up since.
    staleTime: 0,
    gcTime: 0,
  });
  const unfinished = data?.unfinished ?? [];

  function retry() {
    void refetch();
  }

  return {
    unfinished,
    isLoading: isFetching,
    loadError: error,
    retry,
    isAcknowledged,
    setAcknowledged,
    isConfirmDisabled:
      // A failed reload keeps the old `data`, so the error is asked about too.
      enabled &&
      (isFetching || error !== null || !data || (unfinished.length > 0 && !isAcknowledged)),
    onRefused: (refusal) => {
      if (!isUnacknowledgedRefusal(refusal)) return;
      setAcknowledged(false);
      retry();
    },
  };
}
