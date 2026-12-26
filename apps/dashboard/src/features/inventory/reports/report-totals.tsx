"use client";

import { useId } from "react";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent } from "@schoolhub/ui";

import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { TOTAL_LABEL_KEY } from "./report-labels";

/** The server's sums of the report's money columns (`meta.totals`), over every row and not only
 * the page shown. */
export function ReportTotals({ totals }: { totals: Record<string, string> }) {
  const t = useTranslations("inventory");
  const locale = useLocale();
  const headingId = useId();

  return (
    <Card role="group" aria-labelledby={headingId}>
      <CardContent className="space-y-3">
        <h2 id={headingId} className="text-sm font-medium text-foreground">
          {t("reports.totals.title")}
        </h2>
        <dl className="flex flex-wrap gap-x-8 gap-y-3">
          {Object.entries(totals).map(([column, total]) => (
            <div key={column}>
              <dt className="text-sm text-muted-foreground">
                {enumLabel(t, TOTAL_LABEL_KEY, column)}
              </dt>
              <dd className="font-medium tabular-nums">{formatMoney(locale, total)}</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-muted-foreground">{t("reports.totals.hint")}</p>
      </CardContent>
    </Card>
  );
}
