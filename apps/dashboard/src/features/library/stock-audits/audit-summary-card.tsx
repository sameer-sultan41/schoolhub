"use client";

import { useLocale, useTranslations } from "next-intl";
import { Alert, AlertDescription, Card, CardContent, CardHeader, CardTitle } from "@schoolhub/ui";

import { DetailFact } from "@/components/detail-fact";
import type { StockAuditRecord } from "@/services";

/** A closed audit's result, as counted when it closed. The API leaves it out of a whole-school
 * audit for a viewer who may read only some campuses. */
export function AuditSummaryCard({ summary }: Pick<StockAuditRecord, "summary">) {
  const t = useTranslations("library.stockAudits.result");
  const locale = useLocale();

  if (summary === null) {
    return (
      <Alert variant="info">
        <AlertDescription>{t("hidden")}</AlertDescription>
      </Alert>
    );
  }
  const facts = [
    { label: t("expected"), value: summary.expected },
    { label: t("scanned"), value: summary.scanned },
    { label: t("missing"), value: summary.missing },
    { label: t("unexpected"), value: summary.unexpected },
    { label: t("onLoan"), value: summary.on_loan },
    { label: t("markedLost"), value: summary.marked_lost },
    { label: t("markedWithdrawn"), value: summary.marked_withdrawn },
  ];
  return (
    <Card>
      <CardHeader className="py-4">
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {facts.map(({ label, value }) => (
            <DetailFact key={label} label={label}>
              {value.toLocaleString(locale)}
            </DetailFact>
          ))}
        </dl>
      </CardContent>
    </Card>
  );
}
