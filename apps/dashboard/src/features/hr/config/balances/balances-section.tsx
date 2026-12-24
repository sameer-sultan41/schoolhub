"use client";

import { Suspense, useState } from "react";
import { useTranslations } from "next-intl";
import { Button } from "@schoolhub/ui";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { YearCloseDialog } from "@/features/hr/config/year-close/year-close-dialog";
import { BalancesTable } from "./balances-table";

/** `/hr/balances`: the balances list and Close leave year. The `hr.year-close` notice links here. */
export function BalancesSection() {
  const t = useTranslations("hr.balances");
  const [closing, setClosing] = useState(false);
  return (
    <div className="space-y-5">
      <Toolbar>
        <ToolbarHeading title={t("title")} description={t("summary")} />
        <ToolbarActions>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setClosing(true);
            }}
          >
            {t("yearClose.action")}
          </Button>
        </ToolbarActions>
      </Toolbar>
      <Suspense>
        <BalancesTable />
      </Suspense>
      {closing && (
        <YearCloseDialog
          onOpenChange={(open) => {
            if (!open) setClosing(false);
          }}
        />
      )}
    </div>
  );
}
