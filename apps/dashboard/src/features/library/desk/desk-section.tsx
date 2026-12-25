"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { EmptyState, Skeleton } from "@schoolhub/ui";
import { ScanBarcode } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { useCirculationPermissions } from "@/features/library/shared/use-circulation-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { IssueCard } from "./issue-card";
import { ReturnCard } from "./return-card";

/** `/library/desk`: issue and return by scanner or keyboard. Each half shows only to a viewer who
 * can finish it. */
export function DeskSection() {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const { isError, refetch } = useCurrentUser();
  const { isLoaded, canIssueAtDesk, canReturnAtDesk } = useCirculationPermissions();
  const [returnsSent, setReturnsSent] = useState(0);

  function content() {
    if (!isLoaded) {
      if (isError) {
        return (
          <LoadErrorCard
            message={tCommon("permissionsLoadFailed")}
            onRetry={() => {
              void refetch();
            }}
          />
        );
      }
      return (
        <div role="status" aria-busy="true">
          <span className="sr-only">{tCommon("permissionsLoading")}</span>
          <Skeleton className="h-48 w-full" />
        </div>
      );
    }
    if (!canIssueAtDesk && !canReturnAtDesk) {
      return (
        <EmptyState
          icon={ScanBarcode}
          title={t("desk.noAccess")}
          description={t("desk.noAccessDescription")}
        />
      );
    }
    return (
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {canIssueAtDesk && <IssueCard returnsSent={returnsSent} />}
        {canReturnAtDesk && (
          <ReturnCard
            focusOnLoad={!canIssueAtDesk}
            onSent={() => {
              setReturnsSent((count) => count + 1);
            }}
          />
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <Toolbar>
        <ToolbarHeading title={t("desk.title")} description={t("desk.summary")} />
      </Toolbar>
      {content()}
    </div>
  );
}
