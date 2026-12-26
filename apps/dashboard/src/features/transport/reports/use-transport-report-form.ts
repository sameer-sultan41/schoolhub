"use client";

import { useDataGridUrlState } from "@/hooks/use-data-grid-url-state";
import { useUrlParams } from "@/hooks/use-url-params";
import { todayIsoDate } from "@/lib/helpers";
import type { TransportReportKind } from "@/services";
import {
  TRANSPORT_REPORT_DEFAULT_SORTING,
  TRANSPORT_REPORT_FIELDS,
  TRANSPORT_REPORT_NO_COLUMN_IDS,
  TRANSPORT_REPORT_URL_FILTERS,
} from "@/services/modules/transport/reports/transport-reports-constant";
import {
  effectiveTransportReportValues,
  toTransportReportQuery,
  transportReportProblem,
} from "@/services/modules/transport/reports/transport-reports-helper";

/** One transport report's form, all of it in the URL with the table's page: the values in effect,
 * why it can't run, and the report it describes (`draft`, `null` until it can run). */
export function useTransportReportForm(kind: TransportReportKind) {
  const { searchParams, setParams } = useUrlParams();
  const { filters, setFilters, pagination, onPaginationChange, setPageIndex } = useDataGridUrlState(
    {
      filters: TRANSPORT_REPORT_URL_FILTERS,
      sortableIds: TRANSPORT_REPORT_NO_COLUMN_IDS,
      defaultSorting: TRANSPORT_REPORT_DEFAULT_SORTING,
      hideableIds: TRANSPORT_REPORT_NO_COLUMN_IDS,
      trimSearch: false,
    },
  );
  const values = effectiveTransportReportValues(filters, todayIsoDate());
  const draft = toTransportReportQuery(kind, values);

  // The default dates are not in the URL, so a run writes the ones it used: a link copied
  // afterwards names the same report tomorrow.
  function writeDates() {
    if (!draft) return;
    setParams({
      from: draft.startDate ?? null,
      to: draft.endDate ?? null,
      day: draft.on ?? null,
    });
  }

  return {
    values,
    problem: transportReportProblem(kind, values),
    draft,
    /** A report with no range to choose runs on arrival, and so does a link that names one. */
    runsOnArrival: !TRANSPORT_REPORT_FIELDS[kind].period || searchParams.has("from"),
    setFilters,
    writeDates,
    pagination,
    onPaginationChange,
    setPageIndex,
  };
}
