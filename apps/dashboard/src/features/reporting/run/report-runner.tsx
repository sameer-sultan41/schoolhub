"use client";

import { useRef } from "react";
import { skipToken, useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Button, Card, CardContent, EmptyState } from "@schoolhub/ui";
import { CircleAlert, ListFilter } from "lucide-react";

import { ReportFilterForm } from "@/features/reporting/form/report-filter-form";
import { SaveReportButton } from "@/features/reporting/saved/save-report-button";
import { ReportLoadError } from "@/features/reporting/shared/report-load-error";
import { ReportLoading } from "@/features/reporting/shared/report-loading";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";
import { useSchoolToday } from "@/hooks/use-school-today";
import { queryKeys } from "@/lib/query-client";
import { Services, type ReportDefinition } from "@/services";
import {
  REPORT_RUN_RESOURCE,
  REPORTING_QUERY_MODULE,
} from "@/services/modules/reporting/catalog/catalog-constant";
import {
  reportFieldErrors,
  reportFilterField,
  reportFormIssues,
  staleReportFields,
  toReportConfig,
} from "@/services/modules/reporting/catalog/catalog-helper";
import { ReportResult } from "./report-result";
import { StaleSettingsAlert } from "./stale-settings-alert";
import { useReportUrlState } from "./use-report-url-state";

/** Only the page is read here; the filters are `useReportUrlState`'s. */
const PAGE_STATE = {
  filters: {},
  sortableIds: [],
  defaultSorting: [],
  hideableIds: [],
  trimSearch: true,
};

/** One report: its filters, and its rows once everything it needs is set. */
export function ReportRunner({ definition }: { definition: ReportDefinition }) {
  const t = useTranslations("reporting");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const labels = useReportLabels();
  const { isLoading: isZoneLoading } = useSchoolTimeZone();
  const today = useSchoolToday();
  const { values, setValues, applied, isSettling } = useReportUrlState(definition);
  const { pagination, onPaginationChange } = useDataGridUrlState(PAGE_STATE);
  const pageRef = useRef<HTMLDivElement>(null);

  const issues = reportFormIssues(definition, values);
  const staleFields = staleReportFields(definition, values);
  const canRun = Object.keys(reportFormIssues(definition, applied)).length === 0;
  const config = toReportConfig(definition, applied);
  const run = useQuery({
    queryKey: queryKeys.list(REPORTING_QUERY_MODULE, REPORT_RUN_RESOURCE, {
      ...config,
      report: definition.key,
    }),
    queryFn: canRun ? () => Services.reportCatalog.runReport(definition.key, config) : skipToken,
  });
  const refusals = isSettling
    ? {}
    : reportFieldErrors(definition, run.error, tErrors("no_matching_term"));

  function results() {
    const missing = definition.filters
      .filter(({ name }) => issues[reportFilterField(name)]?.code === "required")
      .map(({ name }) => labels.filter(name));
    if (missing.length > 0) {
      return (
        <Card>
          <CardContent>
            <EmptyState
              icon={ListFilter}
              title={t("runner.missingTitle")}
              description={t("runner.missingDescription", {
                filters: new Intl.ListFormat(locale).format(missing),
              })}
            />
          </CardContent>
        </Card>
      );
    }
    const hasIssues = Object.keys(issues).length > staleFields.length;
    // The alert above says why nothing ran.
    if (staleFields.length > 0 && !hasIssues) return null;
    if (hasIssues || Object.keys(refusals).length > 0) {
      return (
        <Card>
          <CardContent>
            <EmptyState
              icon={CircleAlert}
              title={t("runner.invalidTitle")}
              description={t("runner.invalidDescription")}
              // A refusal can pass later (a term added to the calendar); a mistake here cannot.
              action={
                hasIssues ? undefined : (
                  <Button
                    variant="outline"
                    disabled={run.isFetching}
                    onClick={() => {
                      void run.refetch();
                    }}
                  >
                    {t(run.isFetching ? "runner.running" : "runner.runAgain")}
                  </Button>
                )
              }
            />
          </CardContent>
        </Card>
      );
    }
    // Until the change is applied, the answer held is to another question; and a time is only
    // right on the school's clock.
    if (isSettling || run.isPending || isZoneLoading) {
      return <ReportLoading label={t("runner.running")} />;
    }
    if (run.isError) {
      return (
        <ReportLoadError
          error={run.error}
          fallback={t("runner.runError")}
          onRetry={() => {
            void run.refetch();
          }}
        />
      );
    }
    return (
      <ReportResult
        definition={definition}
        config={config}
        run={run.data}
        isRefreshing={run.isFetching}
        onRunAgain={() => {
          void run.refetch();
        }}
        actions={<SaveReportButton definition={definition} config={config} />}
        pagination={pagination}
        onPaginationChange={onPaginationChange}
      />
    );
  }

  return (
    <div ref={pageRef} tabIndex={-1} className="space-y-4 outline-none">
      {staleFields.length > 0 && (
        <StaleSettingsAlert
          onClear={() => {
            setValues({
              ...values,
              unreadable: values.unreadable.filter((field) => !staleFields.includes(field)),
            });
            pageRef.current?.focus();
          }}
        />
      )}
      <ReportFilterForm
        definition={definition}
        value={values}
        onChange={setValues}
        errors={refusals}
        today={today}
      />
      {results()}
    </div>
  );
}
