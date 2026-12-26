"use client";

import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";
import { UserPlus } from "lucide-react";

import type { AssetRecord } from "@/services";
import { BULK_ASSIGN_MAX, LABELS_MAX } from "@/services/modules/inventory/assets/assets-constant";
import { PrintLabelsButton } from "./print-labels-button";

export interface AssetSelectionBarProps {
  selected: readonly AssetRecord[];
  canAssign: boolean;
  canPrint: boolean;
  onAssign: () => void;
  onClear: () => void;
}

/** How many assets are ticked, other pages' included, and what can be done with them together. */
export function AssetSelectionBar({
  selected,
  canAssign,
  canPrint,
  onAssign,
  onClear,
}: AssetSelectionBarProps) {
  const t = useTranslations("inventory.assets.selection");
  const count = selected.length;

  return (
    <div className="mb-4 flex flex-wrap items-center gap-3 empty:hidden">
      {count > 0 && (
        <>
          <p role="status" className="text-sm font-medium text-foreground">
            {t("count", { count })}
          </p>
          <Button variant="ghost" size="sm" onClick={onClear}>
            {t("clear")}
          </Button>
          {canAssign && (
            <Button variant="outline" disabled={count > BULK_ASSIGN_MAX} onClick={onAssign}>
              <UserPlus aria-hidden="true" />
              {t("assign", { count })}
            </Button>
          )}
        </>
      )}
      {canPrint && (
        <PrintLabelsButton
          assetIds={selected.map((asset) => asset.id)}
          label={t("printLabels", { count })}
        />
      )}
      {canAssign && count > BULK_ASSIGN_MAX && (
        <p className="w-full text-sm text-muted-foreground">
          {t("assignLimit", { max: BULK_ASSIGN_MAX })}
        </p>
      )}
      {canPrint && count > LABELS_MAX && (
        <p className="w-full text-sm text-muted-foreground">
          {t("labelsLimit", { max: LABELS_MAX })}
        </p>
      )}
    </div>
  );
}
