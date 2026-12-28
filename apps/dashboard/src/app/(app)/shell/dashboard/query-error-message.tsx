"use client";

import { useTranslations } from "next-intl";

import { resolveErrorMessage } from "@/lib/error-message";

/**
 * Why a dashboard-home widget has nothing to show: the API's own error in the page's language
 * (AGENTS.md's Hard Rule 4), or a general sentence for an error that did not come from the API.
 */
export function QueryErrorMessage({ error }: { error: unknown }) {
  const tErrors = useTranslations("errors");
  const message = resolveErrorMessage(error, tErrors, tErrors("pageErrorTitle"));
  return <p className="p-5 text-sm text-muted-foreground">{message}</p>;
}
