"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import {
  DECISION_OUTCOME_LABEL_KEY,
  DECISION_STATUS_STYLE,
} from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { enumLabel } from "@/lib/enum-label";
import { formatDateTime } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { DECISIONS_RESOURCE } from "@/services/modules/admissions/decisions/decisions-constant";
import { ADMISSIONS_CHILD_PAGE_SIZE, ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

/** The application's decisions, read-only: approving, returning and enrolling
 * are on the decisions queue. */
export function ApplicationDecisionTab({ applicationId }: { applicationId: string }) {
  const t = useTranslations("admissions");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const params = { applicationId, pageSize: ADMISSIONS_CHILD_PAGE_SIZE };
  const query = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, DECISIONS_RESOURCE, params),
    queryFn: () => Services.admissionDecisions.fetchDecisionPage(params),
  });

  if (query.isError) {
    return (
      <LoadErrorCard
        message={t("applications.decisions.loadError")}
        onRetry={() => {
          void query.refetch();
        }}
      />
    );
  }
  if (!query.data) {
    return (
      <div role="status">
        <span className="sr-only">{tCommon("loading")}</span>
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("applications.decisions.title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {query.data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("applications.decisions.empty")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {query.data.items.map((decision) => (
              <li key={decision.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium">
                    {enumLabel(t, DECISION_OUTCOME_LABEL_KEY, decision.decision)}
                  </p>
                  {decision.reason && <p className="text-sm">{decision.reason}</p>}
                  <p className="text-sm text-muted-foreground">
                    {formatDateTime(decision.created_at, locale)}
                  </p>
                </div>
                <AdmissionsStatusBadge status={decision.status} style={DECISION_STATUS_STYLE} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
