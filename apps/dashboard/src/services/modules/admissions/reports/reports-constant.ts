import { isIsoDate, isUuid } from "@/lib/helpers";
import { ADMISSIONS_QUERY_MODULE } from "@/services/shared/admissions";
import { APPLICATION_STATUSES } from "@/services/modules/admissions/applications/applications-constant";
import { ENQUIRY_SOURCES } from "@/services/modules/admissions/enquiries/enquiries-constant";
import { LEAD_STAGES } from "@/services/modules/admissions/leads/leads-constant";
import type {
  AdmissionReportKind,
  AdmissionReportKindFields,
  AdmissionReportQuery,
} from "./reports-type";

/** The admissions reports' constants. */

/** The query-key module a report run lives under, and the job watches its exports use. */
export { ADMISSIONS_QUERY_MODULE as ADMISSION_REPORTS_QUERY_MODULE };
export const ADMISSION_REPORT_RESOURCE = "report";

/**
 * The inputs each kind takes beyond campaign, session, campus and class (every kind takes those),
 * mirroring the API's `FILTERS_BY_KIND`. Keyed by kind so the compiler checks every kind is here.
 */
export const ADMISSION_REPORT_KIND_FIELDS: Record<AdmissionReportKind, AdmissionReportKindFields> =
  {
    funnel: { dates: true, source: true, stage: null },
    "campaign-performance": { dates: true, source: true, stage: null },
    "lead-pipeline": { dates: true, source: true, stage: "lead" },
    "application-register": { dates: true, source: true, stage: "application" },
    "interview-outcomes": { dates: true, source: false, stage: null },
    waitlist: { dates: false, source: false, stage: null },
  };

/** The kinds in the picker's order (the module doc's §13). */
export const ADMISSION_REPORT_KINDS = Object.keys(
  ADMISSION_REPORT_KIND_FIELDS,
) as AdmissionReportKind[];

export const DEFAULT_ADMISSION_REPORT_KIND: AdmissionReportKind = "funnel";

/** The values a `stage` filter takes, by which enum the kind filters on. */
export const ADMISSION_REPORT_STAGES: Record<"lead" | "application", readonly string[]> = {
  lead: LEAD_STAGES,
  application: APPLICATION_STATUSES,
};

/** The report form's URL keys. */
export const ADMISSION_REPORT_URL_KEYS = {
  kind: "kind",
  from: "from",
  to: "to",
  source: "source",
  stage: "stage",
  campaign: "campaign",
  session: "session",
  campus: "campus",
  class: "class",
} as const;

const isDateOrEmpty = (value: string) => value === "" || isIsoDate(value);
const isUuidOrEmpty = (value: string) => value === "" || isUuid(value);
const STAGE_VALUES: readonly string[] = [...LEAD_STAGES, ...APPLICATION_STATUSES];
const SOURCE_VALUES: readonly string[] = ENQUIRY_SOURCES;

/**
 * The report form's URL filters (`useDataGridUrlState`). Every blank is no filter: the reports
 * have no required dates. A stage is checked against the kind's own enum when the query is built.
 */
export const ADMISSION_REPORT_URL_FILTERS = {
  [ADMISSION_REPORT_URL_KEYS.kind]: {
    default: DEFAULT_ADMISSION_REPORT_KIND,
    isValid: (value: string) => Object.hasOwn(ADMISSION_REPORT_KIND_FIELDS, value),
  },
  [ADMISSION_REPORT_URL_KEYS.from]: { default: "", isValid: isDateOrEmpty },
  [ADMISSION_REPORT_URL_KEYS.to]: { default: "", isValid: isDateOrEmpty },
  [ADMISSION_REPORT_URL_KEYS.source]: {
    default: "",
    isValid: (value: string) => value === "" || SOURCE_VALUES.includes(value),
  },
  [ADMISSION_REPORT_URL_KEYS.stage]: {
    default: "",
    isValid: (value: string) => value === "" || STAGE_VALUES.includes(value),
  },
  [ADMISSION_REPORT_URL_KEYS.campaign]: { default: "", isValid: isUuidOrEmpty },
  [ADMISSION_REPORT_URL_KEYS.session]: { default: "", isValid: isUuidOrEmpty },
  [ADMISSION_REPORT_URL_KEYS.campus]: { default: "", isValid: isUuidOrEmpty },
  [ADMISSION_REPORT_URL_KEYS.class]: { default: "", isValid: isUuidOrEmpty },
};

/** The report table keeps the server's row order, and its columns change with the kind. */
export const ADMISSION_REPORT_SORTABLE_IDS: readonly string[] = [];
export const ADMISSION_REPORT_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];
export const ADMISSION_REPORT_HIDEABLE_IDS: readonly string[] = [];

type QueryField = Exclude<keyof AdmissionReportQuery, "kind">;

/** camelCase `AdmissionReportQuery` key -> the report's query param (and the export's body key);
 * the kind is in the path. */
export const ADMISSION_REPORT_QUERY_FIELDS: ReadonlyArray<readonly [QueryField, string]> = [
  ["campaignId", "campaign_id"],
  ["academicSessionId", "academic_session_id"],
  ["campusId", "campus_id"],
  ["classId", "class_id"],
  ["source", "source"],
  ["stage", "stage"],
  ["dateFrom", "date_from"],
  ["dateTo", "date_to"],
];

/** The downloaded file's name hint (the server's `Content-Disposition` wins cross-origin). */
export const ADMISSION_REPORT_FILENAME_PREFIX = "admissions-report";

/** `meta.row_limit` on the 422 a too-large report answers with. */
export const ADMISSION_REPORT_ROW_LIMIT_META_KEY = "row_limit";
