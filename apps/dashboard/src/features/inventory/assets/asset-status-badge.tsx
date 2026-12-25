"use client";

import { useTranslations } from "next-intl";
import { Badge } from "@schoolhub/ui";

import {
  ASSET_STATUS_LABEL_KEY,
  ASSET_STATUS_VARIANT,
} from "@/features/inventory/inventory-labels";
import { enumBadge, enumLabel } from "@/lib/enum-label";
import type { AssetStatus } from "@/services";

export function AssetStatusBadge({ status }: { status: AssetStatus }) {
  const t = useTranslations("inventory");
  return (
    <Badge variant={enumBadge(ASSET_STATUS_VARIANT, status, "secondary")} appearance="light">
      {enumLabel(t, ASSET_STATUS_LABEL_KEY, status)}
    </Badge>
  );
}
