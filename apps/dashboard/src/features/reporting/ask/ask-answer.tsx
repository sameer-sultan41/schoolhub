"use client";

import { useId, useRef, useState } from "react";
import Link from "next/link";
import { skipToken, useQuery } from "@tanstack/react-query";
import type { PaginationState } from "@tanstack/react-table";
import { useLocale, useTranslations } from "next-intl";
import { Alert, AlertContent, AlertDescription, AlertTitle, Button } from "@schoolhub/ui";

import { AiGeneratedBadge } from "@/components/ai-generated-badge";
import { ReportFilterForm } from "@/features/reporting/form/report-filter-form";
import { ReportResult } from "@/features/reporting/run/report-result";
import { reportConfigPath } from "@/features/reporting/run/report-url";
import { StaleSettingsAlert } from "@/features/reporting/run/stale-settings-alert";
import { SaveReportButton } from "@/features/reporting/saved/save-report-button";
import { ReportLoadError } from "@/features/reporting/shared/report-load-error";
import { ReportLoading } from "@/features/reporting/shared/report-loading";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { useSchoolTimeZone } from "@/hooks/use-school-time-zone";
import { useSchoolToday } from "@/hooks/use-school-today";
import { DEFAULT_LIST_PAGE_SIZE, DEFAULT_QUERY_STALE_TIME_MS } from "@/lib/constants";
import { queryKeys } from "@/lib/query-client";
import {
  Services,
  type ReportConfig,
  type ReportDefinition,
  type ResolvedReportForm,
} from "@/services";
import {
  REPORT_RUN_RESOURCE,
  REPORTING_QUERY_MODULE,
} from "@/services/modules/reporting/catalog/catalog-constant";
import {
  REPORT_PERIOD_FIELD,
  reportFieldErrors,
  reportFilterField,
  reportFormIssues,
  staleReportFields,
  toReportConfig,
} from "@/services/modules/reporting/catalog/catalog-helper";

export interface AskedReport extends ResolvedReportForm {
  definition: ReportDefinition;
  /** What the answer ran, its rows already in the cache; null when it was held back. */
  ran: ReportConfig | null;
}

/** The runner's own key, so opening the report does not run it again. */
export const reportRunKey = (report: string, config: ReportConfig) =>
  queryKeys.list(REPORTING_QUERY_MODULE, REPORT_RUN_RESOURCE, { ...config, report });

const FIRST_PAGE: PaginationState = { pageIndex: 0, pageSize: DEFAULT_LIST_PAGE_SIZE };

/** The report a question was read as: its filters to correct, and its rows. After a correction it
 * runs only when the person says so. */
export function AskAnswer({ asked }: { asked: AskedReport }) {
  const { definition, openFields } = asked;
  const t = useTranslations("reporting");
  const tErrors = useTranslations("errors");
  const locale = useLocale();
  const labels = useReportLabels();
  const headingId = useId();
  const answerRef = useRef<HTMLElement>(null);
  const { isLoading: isZoneLoading } = useSchoolTimeZone();
  const today = useSchoolToday();
  const [values, setValues] = useState(asked.values);
  const [applied, setApplied] = useState(asked.ran);
  const [pagination, setPagination] = useState(FIRST_PAGE);

  const config = toReportConfig(definition, values);
  const issues = reportFormIssues(definition, values);
  const staleFields = staleReportFields(definition, values);
  const isApplied = applied !== null && JSON.stringify(applied) === JSON.stringify(config);
  const run = useQuery({
    queryKey: reportRunKey(definition.key, applied ?? {}),
    queryFn:
      applied === null
        ? skipToken
        : () => Services.reportCatalog.runReport(definition.key, applied),
    staleTime: DEFAULT_QUERY_STALE_TIME_MS,
    networkMode: "always",
  });
  const refusals = isApplied
    ? reportFieldErrors(definition, run.error, tErrors("no_matching_term"))
    : {};
  const listed = (names: string[]) => new Intl.ListFormat(locale).format(names);

  /** For a button that goes away once pressed. */
  function focusAnswer() {
    answerRef.current?.focus();
  }

  function runAgain() {
    void run.refetch();
    focusAnswer();
  }

  function heldBack() {
    const open = definition.filters.filter(({ name }) =>
      openFields.includes(reportFilterField(name)),
    );
    return (
      <Alert variant="warning" appearance="light">
        <AlertContent>
          <AlertTitle>{t("ask.heldTitle")}</AlertTitle>
          <AlertDescription className="space-y-1">
            <p>{t("ask.heldDescription")}</p>
            {open.length > 0 && (
              <p>
                {t("ask.openFilters", {
                  filters: listed(open.map(({ name }) => labels.filter(name))),
                })}
              </p>
            )}
            {openFields.includes(REPORT_PERIOD_FIELD) && (
              <p>{t("ask.openPeriod", { period: t(`periods.${asked.values.period.name}`) })}</p>
            )}
          </AlertDescription>
        </AlertContent>
      </Alert>
    );
  }

  function toRun() {
    const missing = definition.filters
      .filter(({ name }) => issues[reportFilterField(name)]?.code === "required")
      .map(({ name }) => labels.filter(name));
    const issueCount = Object.keys(issues).length;
    const hasIssues = issueCount > 0;
    // The alert above says why nothing ran.
    if (hasIssues && issueCount === staleFields.length) return null;

    function reason() {
      if (missing.length > 0) return t("ask.missing", { filters: listed(missing) });
      if (hasIssues) return t("runner.invalidDescription");
      return applied === null ? null : t("ask.changed");
    }
    return (
      <div className="flex flex-wrap items-center gap-2.5">
        <Button
          disabled={hasIssues}
          onClick={() => {
            setApplied(config);
            setPagination(FIRST_PAGE);
            focusAnswer();
          }}
        >
          {t("ask.run")}
        </Button>
        <p className="text-sm text-muted-foreground">{reason()}</p>
      </div>
    );
  }

  function results() {
    if (applied === null || !isApplied) return toRun();
    if (Object.keys(refusals).length > 0) {
      return (
        <div className="flex flex-wrap items-center gap-2.5">
          <Button variant="outline" disabled={run.isFetching} onClick={runAgain}>
            {t(run.isFetching ? "runner.running" : "runner.runAgain")}
          </Button>
          <p className="text-sm text-muted-foreground">{t("runner.invalidDescription")}</p>
        </div>
      );
    }
    // A time is only right on the school's clock.
    if (run.isPending || isZoneLoading) return <ReportLoading label={t("runner.running")} />;
    if (run.isError) {
      return (
        <ReportLoadError error={run.error} fallback={t("runner.runError")} onRetry={runAgain} />
      );
    }
    return (
      <ReportResult
        definition={definition}
        config={applied}
        run={run.data}
        isRefreshing={run.isFetching}
        onRunAgain={() => {
          void run.refetch();
        }}
        actions={<SaveReportButton definition={definition} config={applied} />}
        pagination={pagination}
        onPaginationChange={setPagination}
      />
    );
  }

  return (
    <section
      ref={answerRef}
      tabIndex={-1}
      aria-labelledby={headingId}
      className="space-y-4 outline-none"
    >
      <div className="flex flex-wrap items-center gap-2.5">
        <h2 id={headingId} className="min-w-0 text-base font-semibold break-words text-foreground">
          {labels.title(definition)}
        </h2>
        <AiGeneratedBadge />
        {/* Only for what ran here: the page runs at once, and would show more without what is open. */}
        {isApplied && values.unreadable.length === 0 && (
          <Button variant="outline" size="sm" asChild>
            <Link href={reportConfigPath(definition.key, config)}>{t("ask.open")}</Link>
          </Button>
        )}
      </div>
      {staleFields.length > 0 && (
        <StaleSettingsAlert
          texts={{
            title: t("ask.staleTitle"),
            description: t("ask.staleDescription"),
            clear: t("ask.staleClear"),
          }}
          onClear={() => {
            setValues({
              ...values,
              unreadable: values.unreadable.filter((field) => !staleFields.includes(field)),
            });
            focusAnswer();
          }}
        />
      )}
      {applied === null && staleFields.length === 0 && heldBack()}
      <ReportFilterForm
        definition={definition}
        value={values}
        onChange={setValues}
        errors={refusals}
        today={today}
      />
      {results()}
    </section>
  );
}
