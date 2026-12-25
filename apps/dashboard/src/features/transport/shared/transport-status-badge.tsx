"use client";

import { useTranslations } from "next-intl";
import { Badge, BadgeDot } from "@schoolhub/ui";

import { enumBadge, enumLabel } from "@/lib/enum-label";
import type {
  MaintenanceStatus,
  ReconciliationState,
  RideState,
  TransportActiveStatus,
  VehicleStatus,
} from "@/services";
import {
  ACTIVE_STATUS_BADGE,
  ACTIVE_STATUS_KEYS,
  MAINTENANCE_STATUS_BADGE,
  MAINTENANCE_STATUS_KEYS,
  RECONCILIATION_STATE_BADGE,
  RECONCILIATION_STATE_KEYS,
  RIDE_STATE_BADGE,
  RIDE_STATE_KEYS,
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

export function MaintenanceStatusBadge({ status }: { status: MaintenanceStatus }) {
  const t = useTranslations("transport");
  return (
    <Badge variant={enumBadge(MAINTENANCE_STATUS_BADGE, status, "secondary")} appearance="light">
      <BadgeDot />
      {enumLabel(t, MAINTENANCE_STATUS_KEYS, status)}
    </Badge>
  );
}

export function ReconciliationStateBadge({ state }: { state: ReconciliationState }) {
  const t = useTranslations("transport");
  return (
    <Badge variant={enumBadge(RECONCILIATION_STATE_BADGE, state, "secondary")} appearance="light">
      <BadgeDot />
      {enumLabel(t, RECONCILIATION_STATE_KEYS, state)}
    </Badge>
  );
}

export function RideStateBadge({ state }: { state: RideState }) {
  const t = useTranslations("transport");
  return (
    <Badge variant={enumBadge(RIDE_STATE_BADGE, state, "secondary")} appearance="light">
      <BadgeDot />
      {enumLabel(t, RIDE_STATE_KEYS, state)}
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
