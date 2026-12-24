"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import { INTERVIEW_STATUS_STYLE } from "@/features/admissions/admissions-labels";
import { AdmissionsStatusBadge } from "@/features/admissions/admissions-status-badge";
import { formatDateTime } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services } from "@/services";
import { INTERVIEWS_RESOURCE } from "@/services/modules/admissions/interviews/interviews-constant";
import { ADMISSIONS_CHILD_PAGE_SIZE, ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";

/** The application's interviews, read-only: scheduling and results are on the
 * interviews screen. */
export function ApplicationInterviewsTab({ applicationId }: { applicationId: string }) {
  const t = useTranslations("admissions.applications.interviews");
  const tCommon = useTranslations("common");
  const locale = useLocale();
  const params = { applicationId, pageSize: ADMISSIONS_CHILD_PAGE_SIZE };
  const query = useQuery({
    queryKey: queryKeys.list(ADMISSIONS_QUERY_MODULE, INTERVIEWS_RESOURCE, params),
    queryFn: () => Services.interviews.fetchInterviewPage(params),
  });

  if (query.isError) {
    return (
      <LoadErrorCard
        message={t("loadError")}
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
        <CardTitle>{t("title")}</CardTitle>
      </CardHeader>
      <CardContent>
        {query.data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("empty")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {query.data.items.map((interview) => (
              <li key={interview.id} className="flex flex-wrap items-center gap-3 py-3">
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="font-medium">{interview.interviewer_name}</p>
                  <p className="text-sm text-muted-foreground">
                    {formatDateTime(interview.scheduled_at, locale)}
                    {interview.location ? ` · ${interview.location}` : ""}
                  </p>
                  {interview.remarks && <p className="text-sm">{interview.remarks}</p>}
                </div>
                <AdmissionsStatusBadge status={interview.status} style={INTERVIEW_STATUS_STYLE} />
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
