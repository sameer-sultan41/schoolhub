"use client";

import { useTranslations } from "next-intl";
import { Card, EmptyState } from "@schoolhub/ui";
import { FileDown } from "lucide-react";

export interface ReportTooLargeCardProps {
  /** The inline ceiling the server named (`meta.row_limit`). */
  rowLimit: number;
  /** Whether the viewer has the export buttons, and so the export as a way out. */
  canExport: boolean;
}

/** A report over the inline ceiling (the 422 with `meta.row_limit`): export it, or narrow it. */
export function ReportTooLargeCard({ rowLimit, canExport }: ReportTooLargeCardProps) {
  const t = useTranslations("inventory");

  return (
    <Card>
      <EmptyState
        icon={FileDown}
        title={t("reports.tooLarge.title")}
        description={t(canExport ? "reports.tooLarge.description" : "reports.tooLarge.noExport", {
          limit: rowLimit,
        })}
      />
    </Card>
  );
}
