"use client";

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useLocale, useTranslations } from "next-intl";
import { Card, EmptyState } from "@schoolhub/ui";
import { FileChartColumn, SearchX } from "lucide-react";

import { Toolbar, ToolbarActions, ToolbarHeading } from "@/app/(app)/shell/toolbar";
import { SearchInput } from "@/components/search-input";
import { reportPath } from "@/config/paths";
import { AskPanel } from "@/features/reporting/ask/ask-panel";
import { REPORT_QUESTION_KEY } from "@/features/reporting/reporting-permissions";
import { ReportLoadError } from "@/features/reporting/shared/report-load-error";
import { ReportLoading } from "@/features/reporting/shared/report-loading";
import { useReportLabels } from "@/features/reporting/shared/use-report-labels";
import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { useCurrentUser } from "@/hooks/use-current-user";
import { hasPermission } from "@/lib/permissions";
import { queryKeys } from "@/lib/query-client";
import { Services, type ReportDefinition } from "@/services";
import {
  REPORT_AREAS,
  REPORT_CATALOG_RESOURCE,
  REPORTING_QUERY_MODULE,
} from "@/services/modules/reporting/catalog/catalog-constant";
import { reportArea } from "@/services/modules/reporting/catalog/catalog-helper";

/** The search is this list's only state in the address. */
const URL_STATE = {
  filters: {},
  sortableIds: [],
  defaultSorting: [],
  hideableIds: [],
  trimSearch: true,
};

/** `/reports`: every report the viewer can run, by the part of the school it belongs to. */
export function ReportCatalogScreen() {
  const t = useTranslations("reporting");
  const locale = useLocale();
  const labels = useReportLabels();
  const { data: user } = useCurrentUser();
  const { search, searchInput, setSearchInput } = useDataGridUrlState(URL_STATE);
  const reports = useQuery({
    queryKey: queryKeys.list(REPORTING_QUERY_MODULE, REPORT_CATALOG_RESOURCE),
    queryFn: () => Services.reportCatalog.fetchReports(),
  });

  function matches(definition: ReportDefinition) {
    const text = `${labels.title(definition)} ${labels.description(definition)}`;
    return text.toLocaleLowerCase(locale).includes(search.toLocaleLowerCase(locale));
  }

  function results() {
    if (reports.isPending) return <ReportLoading label={t("catalog.loading")} />;
    if (reports.isError) {
      return (
        <ReportLoadError
          error={reports.error}
          fallback={t("catalog.loadError")}
          onRetry={() => {
            void reports.refetch();
          }}
        />
      );
    }
    if (reports.data.length === 0) {
      return (
        <EmptyState
          icon={FileChartColumn}
          title={t("catalog.emptyTitle")}
          description={t("catalog.emptyDescription")}
        />
      );
    }
    const found = reports.data.filter(matches);
    if (found.length === 0) {
      return (
        <EmptyState
          icon={SearchX}
          title={t("catalog.noMatchTitle")}
          description={t("catalog.noMatchDescription")}
        />
      );
    }
    return ([...REPORT_AREAS, "other"] as const).map((area) => {
      const inArea = found.filter(({ key }) => (reportArea(key) ?? "other") === area);
      return inArea.length === 0 ? null : (
        <section key={area} aria-labelledby={`reports-${area}`} className="space-y-3">
          <h2 id={`reports-${area}`} className="text-base font-semibold text-foreground">
            {t(`areas.${area}`)}
          </h2>
          <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {inArea.map((definition) => (
              <li key={definition.key} className="min-w-0">
                <Card className="h-full p-4">
                  <Link
                    href={reportPath(definition.key)}
                    className="text-sm font-medium break-words text-primary hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {labels.title(definition)}
                  </Link>
                  <p className="mt-1 text-sm break-words text-muted-foreground">
                    {labels.description(definition)}
                  </p>
                </Card>
              </li>
            ))}
          </ul>
        </section>
      );
    });
  }

  return (
    <>
      <Toolbar>
        <ToolbarHeading title={t("catalog.title")} description={t("catalog.summary")} />
        <ToolbarActions>
          <SearchInput
            value={searchInput}
            onChange={setSearchInput}
            ariaLabel={t("catalog.search")}
            placeholder={t("catalog.searchPlaceholder")}
            clearLabel={t("catalog.clearSearch")}
          />
        </ToolbarActions>
      </Toolbar>
      <div className="space-y-6">
        {reports.data !== undefined &&
          reports.data.length > 0 &&
          hasPermission(user, REPORT_QUESTION_KEY) && <AskPanel reports={reports.data} />}
        {results()}
      </div>
    </>
  );
}
