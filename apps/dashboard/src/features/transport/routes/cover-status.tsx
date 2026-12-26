"use client";

import { useTranslations } from "next-intl";
import { Badge, BadgeDot } from "@schoolhub/ui";

import { UNCOVERED_REASON_KEYS } from "@/features/transport/shared/transport-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import type { RouteRecord } from "@/services";
import { TRANSPORT_STATUS_ACTIVE } from "@/services/modules/transport/drivers/drivers-constant";

/** Whether a route can run today, with each reason it cannot. An inactive route is not meant to
 * run, so it has no cover status. */
export function CoverStatus({ route }: { route: RouteRecord }) {
  const t = useTranslations("transport");
  if (route.status !== TRANSPORT_STATUS_ACTIVE) return EMPTY_VALUE;
  if (route.uncovered_reasons.length === 0) {
    return (
      <Badge variant="success" appearance="light">
        <BadgeDot />
        {t("routes.covered")}
      </Badge>
    );
  }
  return (
    <div className="flex flex-wrap gap-1">
      {route.uncovered_reasons.map((reason) => (
        <Badge key={reason} variant="destructive" appearance="light">
          {enumLabel(t, UNCOVERED_REASON_KEYS, reason)}
        </Badge>
      ))}
    </div>
  );
}
