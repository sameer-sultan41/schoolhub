"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoansTable } from "./loans-table";

/** `/library/loans`: every loan, with its renew, lost and fine dialogs. The table reads the URL
 * (`useSearchParams`), so it sits in a Suspense boundary. */
export function LoansSection() {
  const t = useTranslations("library");
  return (
    <div className="space-y-5">
      <Toolbar>
        <ToolbarHeading title={t("loans.title")} description={t("loans.summary")} />
      </Toolbar>
      <Suspense>
        <LoansTable />
      </Suspense>
    </div>
  );
}
