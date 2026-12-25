"use client";

import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle } from "@schoolhub/ui";

import { DetailFact } from "@/components/detail-fact";
import { EMPTY_VALUE } from "@/lib/constants";
import { formatDecimal, formatMoney } from "@/lib/format-decimal";
import type { LibraryReportRun } from "@/services";
import { formatShare } from "@/services/modules/library/reports/reports-helper";

type Fact = readonly [label: string, value: string];

/** A report's totals, over every row its filters match and not only the page shown. */
export function LibraryReportTotals({ report }: { report: LibraryReportRun }) {
  const t = useTranslations("library.reports");
  const locale = useLocale();
  const count = (value: number) => value.toLocaleString(locale);

  function facts(): Fact[] {
    switch (report.kind) {
      case "circulation":
        return [
          [t("columns.issues"), count(report.totals.issues)],
          [t("columns.returns"), count(report.totals.returns)],
          [t("columns.lost"), count(report.totals.lost)],
          [t("columns.renewals"), count(report.totals.renewals_of_issued_loans)],
        ];
      case "overdue": {
        const { ageing, fines, overdue_loans } = report.totals;
        const fine = ({ count: fineCount, amount }: (typeof fines)["pending"]) =>
          t("totals.fine", { amount: formatMoney(locale, amount), count: fineCount });
        return [
          [t("totals.overdueLoans"), count(overdue_loans)],
          [t("ageing.days1To7"), count(ageing.days_1_7)],
          [t("ageing.days8To30"), count(ageing.days_8_30)],
          [t("ageing.days31Plus"), count(ageing.days_31_plus)],
          [t("totals.finesPending"), fine(fines.pending)],
          [t("totals.finesPosted"), fine(fines.posted)],
          [t("totals.finesPaid"), fine(fines.paid)],
          [t("totals.finesWaived"), fine(fines.waived)],
        ];
      }
      case "utilization": {
        const { issues_per_active_student: perStudent, ...totals } = report.totals;
        return [
          [t("totals.totalIssues"), count(totals.total_issues)],
          [t("totals.titlesIssued"), count(totals.titles_issued)],
          [t("totals.idleTitles"), count(totals.idle_titles)],
          [t("totals.titlesInStock"), count(totals.titles_in_stock)],
          [t("totals.copiesInStock"), count(totals.copies_in_stock)],
          [t("totals.activeStudents"), count(totals.active_students)],
          [t("totals.activeStudentIssues"), count(totals.active_student_issues)],
          [
            t("totals.issuesPerStudent"),
            perStudent === null ? EMPTY_VALUE : formatDecimal(locale, perStudent),
          ],
        ];
      }
      case "stock-audit": {
        const { totals } = report;
        return [
          [t("totals.audits"), count(totals.audits)],
          [t("columns.expected"), count(totals.expected)],
          [t("columns.scanned"), count(totals.scanned)],
          [t("columns.missing"), count(totals.missing)],
          [t("columns.markedLost"), count(totals.marked_lost)],
          [t("columns.markedWithdrawn"), count(totals.marked_withdrawn)],
          [
            t("columns.lossRate"),
            totals.loss_rate === null ? EMPTY_VALUE : formatShare(locale, totals.loss_rate),
          ],
        ];
      }
    }
  }

  return (
    <Card>
      <CardHeader className="py-4">
        <CardTitle>{t("totals.title")}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {facts().map(([label, value]) => (
            <DetailFact key={label} label={label}>
              {value}
            </DetailFact>
          ))}
        </dl>
        {report.kind === "overdue" && (
          <p className="text-sm text-muted-foreground">{t("totals.finesNote")}</p>
        )}
      </CardContent>
    </Card>
  );
}
