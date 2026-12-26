"use client";

import { useTranslations } from "next-intl";
import { Badge, BadgeDot } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { TransportActiveStatus, VehicleStatus } from "@/services";
import {
  ACTIVE_STATUS_BADGE,
  ACTIVE_STATUS_KEYS,
  VEHICLE_STATUS_BADGE,
  VEHICLE_STATUS_KEYS,
} from "./transport-labels";

export function VehicleStatusBadge({ status }: { status: VehicleStatus }) {
  const t = useTranslations("transport");
  return (
    <Badge variant={enumBadge(VEHICLE_STATUS_BADGE, status, "secondary")} appearance="light">
      <BadgeDot />
      {enumLabel(t, VEHICLE_STATUS_KEYS, status)}
    </Badge>
  );
}

/** A transport record's or a route's status. */
export function ActiveStatusBadge({ status }: { status: TransportActiveStatus }) {
  const t = useTranslations("transport");
  return (
    <Badge variant={enumBadge(ACTIVE_STATUS_BADGE, status, "secondary")} appearance="light">
      <BadgeDot />
      {enumLabel(t, ACTIVE_STATUS_KEYS, status)}
    </Badge>
  );
}
