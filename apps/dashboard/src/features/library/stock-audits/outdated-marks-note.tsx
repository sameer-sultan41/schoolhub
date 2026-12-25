"use client";

import { useTranslations } from "next-intl";

import type { CloseCheck } from "./use-close-check";

/** Names the choices the last check removed, because their copies are no longer missing. */
export function OutdatedMarksNote({ check }: { check: CloseCheck }) {
  const t = useTranslations("library.stockAudits.close");
  const outdated = check.data?.outdated ?? [];
  if (outdated.length === 0) return null;
  return (
    <p className="text-sm break-words text-foreground">
      {t("outdated", {
        count: outdated.length,
        numbers: outdated.map(({ accessionNo }) => accessionNo).join(", "),
      })}
    </p>
  );
}
