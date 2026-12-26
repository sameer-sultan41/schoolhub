import type {
  ReportArea,
  ReportComparisonName,
  ReportDefinition,
  ReportPeriodName,
} from "./catalog-type";

/** The query-key module of every reporting read, and its resources. */
export const REPORTING_QUERY_MODULE = "reporting";
export const REPORT_CATALOG_RESOURCE = "catalog";
export const REPORT_OPTIONS_RESOURCE = "filter-options";
export const REPORT_RUN_RESOURCE = "run";

/** `ROW_LIMIT` in `apps/api/apps/reporting_analytics/catalog/viewset.py`. */
export const REPORT_ROW_LIMIT = 1000;

/** The most choices one `filter-options` read returns, and its longest search text. */
export const REPORT_OPTION_LIMIT = 50;
export const REPORT_SEARCH_MAX_LENGTH = 100;

/** The last day a date can name in the API's `YYYY-MM-DD`. */
export const REPORT_MAX_DATE = "9999-12-31";

const AREAS: Record<ReportArea, true> = {
  admissions: true,
  attendance: true,
  exams: true,
  fees: true,
  certificates: true,
  library: true,
  hr: true,
  inventory: true,
  transport: true,
  engagement: true,
};

/** The catalog's groups, in the page's order. */
export const REPORT_AREAS = Object.keys(AREAS) as ReportArea[];

const RANGE_PERIODS: Record<ReportPeriodName, true> = {
  today: true,
  yesterday: true,
  last_7_days: true,
  last_30_days: true,
  this_month: true,
  last_month: true,
  this_term: true,
  last_term: true,
  this_session: true,
  custom: true,
};

/** The periods each kind of report takes (`periods.py` `PERIOD_NAMES`, `AS_OF_NAMES`). */
export const REPORT_PERIOD_NAMES: Record<ReportDefinition["period"], readonly ReportPeriodName[]> =
  {
    range: Object.keys(RANGE_PERIODS) as ReportPeriodName[],
    as_of: ["today", "yesterday", "custom"],
    none: [],
  };

/** The period a report opens with. */
export const DEFAULT_REPORT_PERIOD: Record<ReportDefinition["period"], ReportPeriodName> = {
  range: "this_month",
  as_of: "today",
  none: "today",
};

export const REPORT_COMPARISONS: readonly ReportComparisonName[] = [
  "previous_period",
  "previous_year",
];
