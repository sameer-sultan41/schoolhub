"use client";

import { useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@schoolhub/ui";

import { DetailFact } from "@/components/detail-fact";
import type { ReportCellFormat } from "@/features/reporting/shared/use-report-format";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import type { CatalogRun } from "@/services";

const AMOUNT_SUFFIX = "_amount";

export interface ReportTotalsProps {
  totals: NonNullable<CatalogRun["totals"]>;
  format: ReportCellFormat;
}

/** The server's totals, over every row the filters match and not only the page shown. */
export function ReportTotals({ totals, format }: ReportTotalsProps) {
  const t = useTranslations("reporting");
  const labels = useReportLabels();

  return (
    <Card>
      <CardHeader className="py-4">
        <CardTitle>{t("runner.totals")}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {Object.entries(totals).map(([key, value]) => (
            <DetailFact key={key} label={labels.total(key)}>
              {/* A total has no column kind: only an amount says what it is, by its name. */}
              {format({ key, kind: key.endsWith(AMOUNT_SUFFIX) ? "money" : "decimal" }, value)}
            </DetailFact>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
