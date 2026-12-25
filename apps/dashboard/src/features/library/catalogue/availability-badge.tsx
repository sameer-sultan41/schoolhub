"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

export interface AvailabilityBadgeProps {
  available: number;
  total: number;
}

/** How many of a title's copies are on the shelf, across every campus. */
export function AvailabilityBadge({ available, total }: AvailabilityBadgeProps) {
  const t = useTranslations("library");
  if (total === 0) return <Badge variant="outline">{t("catalogue.noCopies")}</Badge>;
  return (
    <Badge variant={available > 0 ? "success" : "warning"} appearance="light">
      {t("catalogue.availability", { available, total })}
    </Badge>
  );
}
