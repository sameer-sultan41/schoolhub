"use client";

import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { useUrlParams } from "@/hooks/use-url-params";
import type { CertificateReportFormValues, CertificateReportKind } from "@/services";
import {
  CERTIFICATE_REPORT_CONFIG,
  CERTIFICATE_REPORT_DEFAULT_SORTING,
  CERTIFICATE_REPORT_HIDEABLE_IDS,
  CERTIFICATE_REPORT_SORTABLE_IDS,
  CERTIFICATE_REPORT_URL_FILTERS,
} from "@/services/modules/certificate-reports/certificate-reports-constant";
import {
  certificateReportDates,
  certificateReportProblem,
  toCertificateReportQuery,
} from "@/services/modules/certificate-reports/certificate-reports-helper";

/** One report's form, all of it in the URL with the table's page. `today` is the school's day: a
 * blank range is the 30 days up to it. `draft` is the report the form describes, `null` while it
 * can't run. */
export function useCertificateReportForm(kind: CertificateReportKind, today: string) {
  const { searchParams, setParams } = useUrlParams();
  const { filters, setFilters, pagination, onPaginationChange, setPageIndex } = useDataGridUrlState(
    {
      filters: CERTIFICATE_REPORT_URL_FILTERS,
      sortableIds: CERTIFICATE_REPORT_SORTABLE_IDS,
      defaultSorting: CERTIFICATE_REPORT_DEFAULT_SORTING,
      hideableIds: CERTIFICATE_REPORT_HIDEABLE_IDS,
      trimSearch: false,
    },
  );
  const { range } = CERTIFICATE_REPORT_CONFIG[kind];
  const values: CertificateReportFormValues = {
    ...filters,
    ...certificateReportDates(filters, today),
  };
  const problem = certificateReportProblem(kind, values);

  return {
    values,
    problem,
    draft: problem === null ? toCertificateReportQuery(kind, values) : null,
    /** A link that names its dates runs on arrival, as does a report that takes none. */
    runsOnArrival: !range || searchParams.has("from"),
    setFilters,
    /** Puts the default range in the URL too, so a link copied after a run names its report. */
    writeRange: () => {
      if (range) setParams({ from: values.from, to: values.to });
    },
    pagination,
    onPaginationChange,
    setPageIndex,
  };
}
