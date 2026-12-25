"use client";

import { useRef } from "react";
import { useTranslations } from "next-intl";
import { EmptyState, Skeleton } from "@schoolhub/ui";
import { ScanBarcode } from "lucide-react";

import { Toolbar, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { LoadErrorCard } from "@/components/load-error-card";
import { useCirculationPermissions } from "@/features/library/shared/use-circulation-permissions";
import { useCurrentUser } from "@/hooks/use-current-user";
import { IssueCard } from "./issue-card";
import { ReturnCard } from "./return-card";
import { ScanWatchProvider } from "./scan-watch-provider";

/** `/library/desk`: issue and return by scanner or keyboard. Each half shows only to a viewer who
 * can finish it. */
export function DeskSection() {
  const t = useTranslations("library");
  const tCommon = useTranslations("common");
  const { isError, refetch } = useCurrentUser();
  const { isLoaded, canIssueAtDesk, canReturnAtDesk } = useCirculationPermissions();
  const returnsSentRef = useRef(0);

  function desk() {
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
    return (
      <div className="grid items-start gap-5 lg:grid-cols-2">
        {canIssueAtDesk && <IssueCard returnsSentRef={returnsSentRef} />}
        {canReturnAtDesk && (
          <ReturnCard
            focusOnLoad={!canIssueAtDesk}
            onSent={() => {
              returnsSentRef.current += 1;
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
      {isLoaded && !canIssueAtDesk && !canReturnAtDesk ? (
        <EmptyState
          icon={ScanBarcode}
          title={t("desk.noAccess")}
          description={t("desk.noAccessDescription")}
        />
      ) : (
        // Around the wait for permissions too: a scan can begin before the boxes appear.
        <ScanWatchProvider>{desk()}</ScanWatchProvider>
      )}
    </div>
  );
}
