"use client";

import type { ReactNode } from "react";
import { useTranslations } from "next-intl";
import { Card, EmptyState } from "@schoolhub/ui";
import { FileDown } from "lucide-react";

export interface ReportTooLargeCardProps {
  /** The inline ceiling the server named (`meta.row_limit`). */
  rowLimit: number;
  /** The export buttons; left out for a viewer without the export key. */
  exportButtons?: ReactNode;
}

/** A report over the inline ceiling (the 422 with `meta.row_limit`): an offer to export it. */
export function ReportTooLargeCard({ rowLimit, exportButtons }: ReportTooLargeCardProps) {
  const t = useTranslations("inventory");

  return (
    <Card>
      <EmptyState
        icon={FileDown}
        title={t("reports.tooLarge.title")}
        description={t(
          exportButtons ? "reports.tooLarge.description" : "reports.tooLarge.noExport",
          { limit: rowLimit },
        )}
      />
      {exportButtons && <div className="flex justify-center px-6 pb-6">{exportButtons}</div>}
    </Card>
  );
}
