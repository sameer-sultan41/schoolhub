"use client";

import { Suspense } from "react";
import { useTranslations } from "next-intl";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { FinesTable } from "./fines-table";

/** `/library/fines`: every fine, with its edit, post and waive dialogs. A new fine is assessed from
 * its loan. The table reads the URL (`useSearchParams`), so it sits in a Suspense boundary. */
export function FinesSection() {
  const t = useTranslations("library");
  return (
    <div className="space-y-5">
      <Toolbar>
        <ToolbarHeading title={t("fines.title")} description={t("fines.summary")} />
      </Toolbar>
      <Suspense>
        <FinesTable />
      </Suspense>
    </div>
  );
}
