"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { SectionToolbar } from "@/components/section-toolbar";
import { STOCK_AUDIT_KEYS } from "@/features/library/library-permissions";
import { StartAuditDialog } from "./start-audit-dialog";
import { StockAuditsTable } from "./stock-audits-table";

/** `/library/stock-audits`: every audit, open and closed, and the start of a new one. The table
 * reads the URL, so it sits in a Suspense boundary. */
export function StockAuditsSection() {
  const t = useTranslations("library.stockAudits");
  return (
    <div className="space-y-5">
      <SectionToolbar
        title={t("title")}
        description={t("summary")}
        addLabel={t("actions.start")}
        createKey={STOCK_AUDIT_KEYS.create}
        readKey={STOCK_AUDIT_KEYS.view}
        renderAddDialog={(onOpenChange) => <StartAuditDialog onOpenChange={onOpenChange} />}
      />
      <Suspense>
        <StockAuditsTable />
      </Suspense>
    </div>
  );
}
