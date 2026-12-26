"use client";

import { useLocale, useTranslations } from "next-intl";

import { formatMoney } from "@/lib/format-decimal";
import type { OrderTotals as Totals } from "@/services/modules/inventory/purchase-orders/purchase-orders-helper";

/** An order's subtotal, tax and total. */
export function OrderTotals({ totals }: { totals: Totals }) {
  const t = useTranslations("inventory.purchaseOrders.totals");
  const locale = useLocale();
  const rows = ["subtotal", "tax", "total"] as const;

  return (
    <div role="group" aria-label={t("title")} className="ms-auto max-w-xs text-sm">
      <dl className="space-y-1">
        {rows.map((row) => (
          <div key={row} className="flex items-baseline justify-between gap-4">
            <dt className="text-muted-foreground">{t(row)}</dt>
            <dd className="font-medium tabular-nums">{formatMoney(locale, totals[row])}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
