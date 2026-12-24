"use client";

import { useEffect } from "react";

import type { CertificateTemplate } from "@/services";

interface ChangedElsewhereOptions {
  template: CertificateTemplate | undefined;
  /** The `updated_at` of the template the form holds. */
  filledAt: string | undefined;
  hasUnsavedChanges: boolean;
  /** Must be stable: the effect depends on it. */
  fill: (source: CertificateTemplate) => void;
}

/**
 * Keeps an open draft in step with changes made elsewhere: a form with nothing unsaved takes them,
 * and one with unsaved changes is left alone. Returns whether the user has to choose.
 */
export function useChangedElsewhere({
  template,
  filledAt,
  hasUnsavedChanges,
  fill,
}: ChangedElsewhereOptions): boolean {
  // Later, not just different: a read that began before the user's own save can arrive after it.
  const isBehind =
    template !== undefined &&
    filledAt !== undefined &&
    Date.parse(template.updated_at) > Date.parse(filledAt);

  useEffect(() => {
    if (template && isBehind && !hasUnsavedChanges) fill(template);
  }, [template, isBehind, hasUnsavedChanges, fill]);

  return isBehind && hasUnsavedChanges;
}
