"use client";

import { useTranslations } from "next-intl";
import { Card, EmptyState } from "@schoolhub/ui";
import { FileDown } from "lucide-react";

import type { AdmissionReportQuery } from "@/services";
import { AdmissionReportExport } from "./report-export";

export interface ReportTooLargeCardProps {
  query: AdmissionReportQuery;
  /** The inline ceiling the server named (`meta.row_limit`). */
  rowLimit: number;
  /** `admissions.report.export`: without it the offer is a sentence with no buttons. */
  canExport: boolean;
}

/** A report over the inline ceiling (the 422 with `meta.row_limit`): an offer to export it. */
export function ReportTooLargeCard({ query, rowLimit, canExport }: ReportTooLargeCardProps) {
  const t = useTranslations("admissions");

  return (
    <Card>
      <EmptyState
        icon={FileDown}
        title={t("reports.tooLarge.title")}
        description={t(canExport ? "reports.tooLarge.description" : "reports.tooLarge.noExport", {
          limit: rowLimit,
        })}
      />
      {canExport && (
        <div className="flex justify-center px-6 pb-6">
          <AdmissionReportExport query={query} />
        </div>
      )}
    </Card>
  );
}
