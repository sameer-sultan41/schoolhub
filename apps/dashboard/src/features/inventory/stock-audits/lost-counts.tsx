"use client";

import { useTranslations } from "next-intl";
import { Alert, AlertDescription } from "@schoolhub/ui";

import type { InventoryStockAuditItemRecord, StockCountLine } from "@/services";

export interface LostCountsProps {
  status: "closed" | "canceled";
  items: readonly InventoryStockAuditItemRecord[];
  /** The counts typed here that the ended count can no longer take. */
  unsaved: readonly StockCountLine[];
}

/** What was typed and not saved when someone else ended the count, so it can be written down. */
export function LostCounts({ status, items, unsaved }: LostCountsProps) {
  const t = useTranslations("inventory.stockAudits.sheet");
  const byId = new Map(items.map((item) => [item.stock_item_id, item]));

  return (
    <Alert variant="warning" appearance="light" className="mb-4">
      <AlertDescription>
        <p>{t(`lost.${status}`)}</p>
        <ul aria-label={t("lost.title")} className="mt-2 max-h-64 list-disc overflow-y-auto ps-5">
          {unsaved.map((line) => {
            const item = byId.get(line.stock_item_id);
            // As typed: it may be the malformed count that held up the save.
            const typed = line.counted_quantity;
            return (
              <li key={line.stock_item_id}>
                {item?.stock_item_name}:{" "}
                <bdi>{typed === null ? t("notCounted") : `${typed} ${item?.unit ?? ""}`}</bdi>
              </li>
            );
          })}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
