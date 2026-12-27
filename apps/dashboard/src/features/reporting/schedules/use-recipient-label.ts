"use client";

import { useCallback } from "react";
import { useTranslations } from "next-intl";

import type { ScheduleRecipient } from "@/services/modules/reporting/schedules/schedules.schema";

/** Names a recipient, saying which are roles; one that is no longer available has no name. */
export function useRecipientLabel() {
  const t = useTranslations("reporting.schedules");
  return useCallback(
    ({ kind, name }: Pick<ScheduleRecipient, "kind" | "name">) => {
      const shown = name ?? t("gone");
      return kind === "role" ? t("role", { name: shown }) : shown;
    },
    [t],
  );
}
