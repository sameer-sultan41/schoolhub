"use client";

import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Card, CardContent, CardHeader, CardTitle, Skeleton } from "@schoolhub/ui";

import { LoadErrorCard } from "@/components/load-error-card";
import { HrAiLabel } from "@/features/hr/shared/hr-ai-label";
import { isModuleDisabled } from "@/features/hr/shared/is-module-disabled";
import { formatDate } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { Services, type HrAnomaly } from "@/services";
import {
  HR_ANOMALIES_RESOURCE,
  HR_REPORTS_QUERY_MODULE,
} from "@/services/modules/hr-reports/hr-reports-constant";
import { hrAnomalyEvidence } from "@/services/modules/hr-reports/hr-reports-helper";

/** One flag's figures, in words: what the rule counted, so HR can judge it. */
function AnomalyEvidence({ anomaly }: { anomaly: HrAnomaly }) {
  const t = useTranslations("hr.anomalies.evidence");
  const locale = useLocale();
  const evidence = hrAnomalyEvidence(anomaly);
  const dates = (values: string[]) => values.map((value) => formatDate(value, locale)).join(", ");

  switch (evidence.rule) {
    case "adjacent_weekend_sick":
      return (
        <>
          <p>
            {t("weekend", {
              adjacent: evidence.adjacentDays,
              sick: evidence.sickDays,
              share: Math.round(evidence.share * 100),
            })}
          </p>
          {evidence.dates.length > 0 && (
            <p className="text-muted-foreground">{t("dates", { dates: dates(evidence.dates) })}</p>
          )}
        </>
      );
    case "pre_holiday_cluster":
      return (
        <>
          <p>{t("preHoliday", { starts: evidence.starts })}</p>
          <ul className="text-muted-foreground">
            {evidence.leave.map((leave) => (
              <li key={leave.startDate}>
                {t("preHolidayLeave", {
                  date: formatDate(leave.startDate, locale),
                  holiday: leave.holiday,
                })}
              </li>
            ))}
          </ul>
        </>
      );
    case "lateness_outlier":
      return (
        <p>{t("lateness", { marks: evidence.lateMarks, minutes: evidence.meanLateMinutes })}</p>
      );
  }
}

export interface HrAnomaliesPanelProps {
  /** The campus the report form names; empty for every campus the viewer can see. */
  campusId: string;
}

/**
 * Leave and attendance patterns worth a look (AI-HRL-01), labelled advisory: each flag shows
 * the figures behind it, and nothing acts on one. A school with the feature off gets a 403
 * `module_disabled`, and the panel hides.
 */
export function HrAnomaliesPanel({ campusId }: HrAnomaliesPanelProps) {
  const t = useTranslations("hr.anomalies");
  const locale = useLocale();
  const query = useQuery({
    queryKey: queryKeys.list(HR_REPORTS_QUERY_MODULE, HR_ANOMALIES_RESOURCE, { campusId }),
    queryFn: () => Services.hrReports.fetchHrAnomalies(campusId ? { campusId } : {}),
  });

  if (query.isError && isModuleDisabled(query.error)) return null;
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

  const data = query.data;
  const rulesOff = data?.rules.filter((rule) => !rule.enabled) ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center gap-2">
        <CardTitle>{t("title")}</CardTitle>
        <HrAiLabel kind="advisory" />
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {data === undefined ? (
          <div role="status" aria-busy="true">
            <span className="sr-only">{t("loading")}</span>
            <Skeleton className="h-16" />
          </div>
        ) : (
          <>
            <p className="text-muted-foreground">
              {t("window", {
                from: formatDate(data.window_start, locale),
                to: formatDate(data.as_of, locale),
              })}
            </p>
            {data.anomalies.length === 0 ? (
              <p>{t("none")}</p>
            ) : (
              <ul className="divide-y divide-border">
                {data.anomalies.map((anomaly) => (
                  <li key={`${anomaly.staff_id}-${anomaly.rule}`} className="space-y-1 py-2">
                    <p className="font-medium text-foreground">
                      {t("flag", {
                        name: anomaly.staff_name,
                        number: anomaly.employee_number,
                        rule: t(`rules.${anomaly.rule}`),
                      })}
                    </p>
                    <AnomalyEvidence anomaly={anomaly} />
                  </li>
                ))}
              </ul>
            )}
            {rulesOff.length > 0 && (
              <p className="text-muted-foreground">
                {t("rulesOff", {
                  rules: rulesOff.map((rule) => t(`rules.${rule.rule}`)).join(", "),
                })}
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
