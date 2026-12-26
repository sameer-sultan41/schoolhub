"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import {
  MAINTENANCE_STATUS_LABEL_KEY,
  MAINTENANCE_STATUS_VARIANT,
} from "@/features/inventory/inventory-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { AssetMaintenanceStatus } from "@/services";

export function MaintenanceStatusBadge({ status }: { status: AssetMaintenanceStatus }) {
  const t = useTranslations("inventory");
  return (
    <Badge variant={enumBadge(MAINTENANCE_STATUS_VARIANT, status, "secondary")} appearance="light">
      {enumLabel(t, MAINTENANCE_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}
