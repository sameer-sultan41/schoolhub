"use client";

import { useMemo } from "react";
import { useLocale, useTranslations } from "next-intl";
import type { ColumnDef } from "@tanstack/react-table";

import { reportColumn as column } from "@/components/reports/report-column";
import { MEMBER_TYPE_LABEL_KEY } from "@/features/library/shared/circulation-labels";
import { EMPTY_VALUE } from "@/lib/constants";
import { enumLabel } from "@/lib/enum-label";
import { formatMoney } from "@/lib/format-decimal";
import { formatDate } from "@/lib/helpers";
import type { LibraryReportKind, LibraryReportRowOf } from "@/services";
import { formatShare } from "@/services/modules/library/reports/reports-helper";
import { AGEING_LABEL_KEY } from "./library-report-labels";

/** Each kind's columns, typed on its own row. */
export type LibraryReportColumns = {
  [K in LibraryReportKind]: ColumnDef<LibraryReportRowOf<K>>[];
};

/** The columns of every library report, in the server's row order. */
export function useLibraryReportColumns(): LibraryReportColumns {
  const t = useTranslations("library");
  const locale = useLocale();

  return useMemo(() => {
    const monthName = new Intl.DateTimeFormat(locale, { month: "long", year: "numeric" });
    // Midnight local time, so the first of a month never reads as the month before.
    const month = (value: string) => monthName.format(new Date(`${value}T00:00:00`));
    const count = (value: number) => value.toLocaleString(locale);
    const name = (value: string | null, fallback: string = EMPTY_VALUE) => (
      <bdi>{value || fallback}</bdi>
    );
    const code = (value: string) => <span dir="ltr">{value}</span>;

    const circulation = column<LibraryReportRowOf<"circulation">>;
    const overdue = column<LibraryReportRowOf<"overdue">>;
    const utilization = column<LibraryReportRowOf<"utilization">>;
    const stockAudit = column<LibraryReportRowOf<"stock-audit">>;

    return {
      circulation: [
        circulation("month", t("reports.columns.month"), (row) => month(row.month)),
        circulation("member_type", t("reports.columns.memberType"), (row) =>
          enumLabel(t, MEMBER_TYPE_LABEL_KEY, row.member_type),
        ),
        circulation("class", t("reports.columns.classNow"), (row) => name(row.class_name)),
        circulation("issues", t("reports.columns.issues"), (row) => count(row.issues)),
        circulation("returns", t("reports.columns.returns"), (row) => count(row.returns)),
        circulation("lost", t("reports.columns.lost"), (row) => count(row.lost)),
        circulation("renewals", t("reports.columns.renewals"), (row) =>
          count(row.renewals_of_issued_loans),
        ),
      ],
      overdue: [
        overdue("title", t("reports.columns.title"), (row) => name(row.book_title)),
        overdue("accession_no", t("copies.form.accessionNo"), (row) => code(row.accession_no)),
        overdue("campus", t("reports.columns.campus"), (row) =>
          name(row.campus_name, t("copies.sharedCampus")),
        ),
        overdue("member", t("reports.columns.member"), (row) => name(row.member_name)),
        overdue("member_no", t("reports.columns.memberNo"), (row) => code(row.member_no)),
        overdue("member_type", t("reports.columns.memberType"), (row) =>
          enumLabel(t, MEMBER_TYPE_LABEL_KEY, row.member_type),
        ),
        overdue("class", t("reports.columns.classNow"), (row) => name(row.class_name)),
        overdue("issued_on", t("reports.columns.issuedOn"), (row) =>
          formatDate(row.issued_on, locale),
        ),
        overdue("due_on", t("reports.columns.dueOn"), (row) => formatDate(row.due_on, locale)),
        overdue("days_late", t("reports.columns.daysLate"), (row) => count(row.days_late)),
        overdue("ageing", t("reports.columns.ageing"), (row) =>
          enumLabel(t, AGEING_LABEL_KEY, row.ageing_bucket),
        ),
        overdue("pending_fines", t("reports.columns.pendingFines"), (row) =>
          formatMoney(locale, row.pending_fines),
        ),
      ],
      utilization: [
        utilization("title", t("reports.columns.title"), (row) => name(row.title)),
        utilization("authors", t("catalogue.columns.authors"), (row) => name(row.authors)),
        utilization("category", t("reports.columns.category"), (row) =>
          name(row.book_category_name),
        ),
        utilization("copies", t("reports.columns.copiesHeld"), (row) => count(row.copies_held)),
        utilization("issues", t("reports.columns.issues"), (row) => count(row.issues)),
      ],
      "stock-audit": [
        stockAudit("closed_on", t("reports.columns.closedOn"), (row) =>
          formatDate(row.closed_on, locale),
        ),
        stockAudit("campus", t("reports.columns.campus"), (row) =>
          name(row.campus_name, t("stockAudits.wholeSchool")),
        ),
        stockAudit("category", t("reports.columns.category"), (row) =>
          name(row.book_category_name, t("stockAudits.everyCategory")),
        ),
        stockAudit("expected", t("reports.columns.expected"), (row) => count(row.expected)),
        stockAudit("scanned", t("reports.columns.scanned"), (row) => count(row.scanned)),
        stockAudit("missing", t("reports.columns.missing"), (row) => count(row.missing)),
        stockAudit("marked_lost", t("reports.columns.markedLost"), (row) => count(row.marked_lost)),
        stockAudit("marked_withdrawn", t("reports.columns.markedWithdrawn"), (row) =>
          count(row.marked_withdrawn),
        ),
        stockAudit("loss_rate", t("reports.columns.lossRate"), (row) =>
          row.loss_rate === null ? EMPTY_VALUE : formatShare(locale, row.loss_rate),
        ),
      ],
    };
  }, [t, locale]);
}
