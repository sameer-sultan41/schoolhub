"use client";

import { useTranslations } from "next-intl";

import { foldUnknownFieldErrors, NON_FIELD, resolveErrorMessage } from "@/lib/error-message";

/**
 * Why a dashboard-home widget has nothing to show: the API's own error in the page's language
 * (AGENTS.md's Hard Rule 4), or a general sentence for an error that did not come from the API.
 * A widget has no fields, so a reason the API gives for one is shown as it is.
 */
export function QueryErrorMessage({ error }: { error: unknown }) {
  const tErrors = useTranslations("errors");
  const message = resolveErrorMessage(
    foldUnknownFieldErrors(error),
    tErrors,
    tErrors("pageErrorTitle"),
    NON_FIELD,
  );
  return <p className="p-5 text-sm text-muted-foreground">{message}</p>;
}
