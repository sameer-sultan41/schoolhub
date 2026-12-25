"use client";

import { useTranslations } from "next-intl";
import { EmptyState } from "@schoolhub/ui";
import { ScanBarcode } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { useCirculationPermissions } from "@/features/library/shared/use-circulation-permissions";
import { IssueCard } from "./issue-card";
import { ReturnCard } from "./return-card";

/** `/library/desk`: issue and return by scanner or keyboard. Each half shows only to a viewer who
 * can finish it. */
export function DeskSection() {
  const t = useTranslations("library");
  const { isLoaded, canIssueAtDesk, canReturnAtDesk } = useCirculationPermissions();

  return (
    <div className="space-y-5">
      <Toolbar>
        <ToolbarHeading title={t("desk.title")} description={t("desk.summary")} />
      </Toolbar>
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {canIssueAtDesk && <IssueCard />}
        {canReturnAtDesk && <ReturnCard focusOnLoad={!canIssueAtDesk} />}
      </div>
      {isLoaded && !canIssueAtDesk && !canReturnAtDesk && (
        <EmptyState
          icon={ScanBarcode}
          title={t("desk.noAccess")}
          description={t("desk.noAccessDescription")}
        />
      )}
    </div>
  );
}
