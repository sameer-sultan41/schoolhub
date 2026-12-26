"use client";

import { useLocale, useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import { EMPTY_VALUE } from "@/lib/constants";
import { formatDate, todayIsoDate } from "@/lib/helpers";
import { expiryState } from "@/services/shared/transport";

export interface ExpiryDateProps {
  /** `YYYY-MM-DD`, or none on file. */
  value: string | null | undefined;
  /** False for a record out of use: its date is shown, but nothing about it is due. */
  isWatched: boolean;
}

/** An expiry date, with a badge once it has passed or falls due within 30 days. */
export function ExpiryDate({ value, isWatched }: ExpiryDateProps) {
  const t = useTranslations("transport.expiry");
  const locale = useLocale();
  if (!value) return EMPTY_VALUE;

  const state = isWatched ? expiryState(value, todayIsoDate()) : "valid";
  return (
    <span className="inline-flex flex-wrap items-center gap-2">
      {formatDate(value, locale)}
      {state !== "valid" && (
        <Badge variant={state === "expired" ? "destructive" : "warning"} appearance="light">
          {t(state)}
        </Badge>
      )}
    </span>
  );
}
