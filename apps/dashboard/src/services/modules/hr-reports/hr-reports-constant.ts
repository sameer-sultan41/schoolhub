import { isIsoDate, isUuid } from "@/lib/helpers";
import { PDF_ROW_LIMIT } from "@/services/shared/report-export";
import type {
  HrReportKind,
  HrReportKindFields,
  HrReportQuery,
  HrReportView,
  LopSummaryQuery,
} from "./hr-reports-type";

/** The hr-reports module's constants. */

/** The query-key module the reports, LOP and anomalies live under. */
export const HR_REPORTS_QUERY_MODULE = "hr-reports";
export const HR_REPORT_RESOURCE = "report";
export const HR_REPORT_SUMMARY_RESOURCE = "summary";
export const HR_ANOMALIES_RESOURCE = "anomalies";
export const LOP_SUMMARY_RESOURCE = "lop-summary";

/** Mirrors `builders.MAX_REPORT_RANGE_DAYS` (inclusive); the server re-validates the range. */
export const HR_REPORT_MAX_RANGE_DAYS = 366;
/** Mirrors `lop.services.MAX_LOP_RANGE_DAYS` (inclusive); the server re-validates the range. */
export const LOP_MAX_RANGE_DAYS = 62;

/** Mirrors `builders.SYNCHRONOUS_ROW_LIMIT`, which is the PDF limit: a larger report is built as
 * a file, and never as a PDF. */
export const HR_REPORT_INLINE_ROW_LIMIT = PDF_ROW_LIMIT;

/** The AI summary facts the panel labels: the keys `summary_facts` in
 * `apps/api/apps/hr_leave/ai.py` emits, minus the internal `rows_shown`. Any other key is not
 * shown. Each has a `hr.summary.facts.<key>` message. */
export const HR_SUMMARY_FACT_KEYS = [
  "period_start",
  "period_end",
  "row_count",
  "staff_count",
  "balance_count",
  "total_entitled_days",
  "total_carried_forward_days",
  "total_used_days",
  "total_pending_days",
  "total_available_days",
  "overdrawn_count",
  "request_count",
  "requested_days",
  "approved_count",
  "approved_days",
  "pending_count",
  "rejected_count",
  "cancelled_count",
  "total_days_out",
  "exception_count",
  "late_count",
  "early_departure_count",
  "uninformed_absence_count",
  "total_late_minutes",
  "total_unpaid_days",
] as const;
export type HrSummaryFactKey = (typeof HR_SUMMARY_FACT_KEYS)[number];

/** The facts that are ISO dates; every other fact is a number. */
export const HR_SUMMARY_DATE_FACTS: readonly HrSummaryFactKey[] = ["period_start", "period_end"];

/** Which inputs each kind takes, keyed so the compiler checks it against the generated union. */
export const HR_REPORT_KIND_FIELDS: Record<HrReportKind, HrReportKindFields> = {
  "leave-register": {
    leaveType: true,
    view: false,
    staff: false,
    summarize: true,
    maxRangeDays: HR_REPORT_MAX_RANGE_DAYS,
  },
  "leave-balance": {
    leaveType: true,
    view: false,
    staff: false,
    summarize: true,
    maxRangeDays: HR_REPORT_MAX_RANGE_DAYS,
  },
  "absence-calendar": {
    leaveType: true,
    view: true,
    staff: false,
    summarize: true,
    maxRangeDays: HR_REPORT_MAX_RANGE_DAYS,
  },
  "attendance-exceptions": {
    leaveType: false,
    view: false,
    staff: false,
    summarize: true,
    maxRangeDays: HR_REPORT_MAX_RANGE_DAYS,
  },
  lop: {
    leaveType: true,
    view: false,
    staff: false,
    summarize: true,
    maxRangeDays: LOP_MAX_RANGE_DAYS,
  },
  "staff-history": {
    leaveType: false,
    view: false,
    staff: true,
    summarize: false,
    maxRangeDays: HR_REPORT_MAX_RANGE_DAYS,
  },
};

/** The kinds in the tabs' order (hr-leave.md §13). */
export const HR_REPORT_KINDS: readonly HrReportKind[] = [
  "leave-register",
  "leave-balance",
  "absence-calendar",
  "attendance-exceptions",
  "lop",
  "staff-history",
];

export const DEFAULT_HR_REPORT_KIND: HrReportKind = "leave-register";

export const HR_REPORT_VIEWS: readonly HrReportView[] = ["daily", "weekly"];
export const DEFAULT_HR_REPORT_VIEW: HrReportView = "daily";

/** A range report opens on this many calendar days, today included. */
export const HR_REPORT_DEFAULT_RANGE_DAYS = 30;

/** The report form's URL keys. */
export const HR_REPORT_URL_KEYS = {
  from: "from",
  to: "to",
  campus: "campus",
  department: "department",
  designation: "designation",
  leaveType: "leave_type",
  staff: "staff",
  view: "view",
} as const;

const isDateOrEmpty = (value: string) => value === "" || isIsoDate(value);
const isUuidOrEmpty = (value: string) => value === "" || isUuid(value);

/** The report form's URL filters (`useDataGridUrlState`). A blank date is the default range
 * (none for a staff history). */
export const HR_REPORT_URL_FILTERS = {
  [HR_REPORT_URL_KEYS.from]: { default: "", isValid: isDateOrEmpty },
  [HR_REPORT_URL_KEYS.to]: { default: "", isValid: isDateOrEmpty },
  [HR_REPORT_URL_KEYS.campus]: { default: "", isValid: isUuidOrEmpty },
  [HR_REPORT_URL_KEYS.department]: { default: "", isValid: isUuidOrEmpty },
  [HR_REPORT_URL_KEYS.designation]: { default: "", isValid: isUuidOrEmpty },
  [HR_REPORT_URL_KEYS.leaveType]: { default: "", isValid: isUuidOrEmpty },
  [HR_REPORT_URL_KEYS.staff]: { default: "", isValid: isUuidOrEmpty },
  [HR_REPORT_URL_KEYS.view]: {
    default: DEFAULT_HR_REPORT_VIEW,
    isValid: (value: string) => (HR_REPORT_VIEWS as readonly string[]).includes(value),
  },
};

/** The LOP screen's URL filters: a range (default: this month) and a campus. */
export const LOP_URL_FILTERS = {
  [HR_REPORT_URL_KEYS.from]: { default: "", isValid: isDateOrEmpty },
  [HR_REPORT_URL_KEYS.to]: { default: "", isValid: isDateOrEmpty },
  [HR_REPORT_URL_KEYS.campus]: { default: "", isValid: isUuidOrEmpty },
};

/** The report tables keep the server's row order, and their columns change with the kind. */
export const HR_REPORT_SORTABLE_IDS: readonly string[] = [];
export const HR_REPORT_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];
export const HR_REPORT_HIDEABLE_IDS: readonly string[] = [];

type HrReportQueryField = Exclude<keyof HrReportQuery, "kind">;

/** camelCase `HrReportQuery` key -> the report's query param; `kind` is the path. */
export const HR_REPORT_QUERY_FIELDS: ReadonlyArray<readonly [HrReportQueryField, string]> = [
  ["startDate", "start_date"],
  ["endDate", "end_date"],
  ["campusId", "campus"],
  ["departmentId", "department"],
  ["designationId", "designation"],
  ["leaveTypeId", "leave_type"],
  ["staffId", "staff"],
  ["view", "view"],
];

export const LOP_QUERY_FIELDS: ReadonlyArray<readonly [keyof LopSummaryQuery, string]> = [
  ["startDate", "start_date"],
  ["endDate", "end_date"],
  ["campusId", "campus"],
];

/** The downloaded file's name hint (the server's `Content-Disposition` wins cross-origin). */
export const HR_REPORT_FILENAME_PREFIX = "hr-report";
