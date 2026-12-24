"use client";

import { useEffect } from "react";

interface ChangedElsewhereOptions<TSource extends { updated_at: string }> {
  /** The record as last read. */
  source: TSource | undefined;
  /** The `updated_at` of the record the form holds. */
  filledAt: string | undefined;
  hasUnsavedChanges: boolean;
  /** Must be stable: the effect depends on it. */
  fill: (source: TSource) => void;
}

/**
 * Keeps an open draft in step with changes made elsewhere: a form with nothing unsaved takes them,
 * and one with unsaved changes is left alone. Returns whether the user has to choose.
 */
export function useChangedElsewhere<TSource extends { updated_at: string }>({
  source,
  filledAt,
  hasUnsavedChanges,
  fill,
}: ChangedElsewhereOptions<TSource>): boolean {
  // Later, not just different: a read that began before the user's own save can arrive after it.
  const isBehind =
    source !== undefined &&
    filledAt !== undefined &&
    Date.parse(source.updated_at) > Date.parse(filledAt);

  useEffect(() => {
    if (source && isBehind && !hasUnsavedChanges) fill(source);
  }, [source, isBehind, hasUnsavedChanges, fill]);

  return isBehind && hasUnsavedChanges;
}
