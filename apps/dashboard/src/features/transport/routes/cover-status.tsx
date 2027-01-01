"use client";

import { useTranslations } from "next-intl";
import { Badge, BadgeDot } from "@schoolhub/ui";

import {
  ROUTE_WARNING_KEYS,
  UNCOVERED_REASON_KEYS,
} from "@/features/transport/shared/transport-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import type { RouteRecord } from "@/services";
import { TRANSPORT_STATUS_ACTIVE } from "@/services/modules/transport/drivers/drivers-constant";

/** Whether a route can run today, with each reason it cannot, then its vehicle's expired papers,
 * which alone do not stop it. An inactive route is not meant to run, so it has no cover status. */
export function CoverStatus({ route }: { route: RouteRecord }) {
  const t = useTranslations("transport");
  if (route.status !== TRANSPORT_STATUS_ACTIVE) return EMPTY_VALUE;
  return (
    <div className="flex flex-wrap gap-1">
      {route.uncovered_reasons.length === 0 && (
        <Badge variant="success" appearance="light">
          <BadgeDot />
          {t("routes.covered")}
        </Badge>
      )}
      {route.uncovered_reasons.map((reason) => (
        <Badge key={reason} variant="destructive" appearance="light">
          {enumLabel(t, UNCOVERED_REASON_KEYS, reason)}
        </Badge>
      ))}
      {route.warnings.map((warning) => (
        <Badge key={warning} variant="warning" appearance="light">
          {enumLabel(t, ROUTE_WARNING_KEYS, warning)}
        </Badge>
      ))}
    </div>
  );
}
