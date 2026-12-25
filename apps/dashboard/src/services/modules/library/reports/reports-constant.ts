import { isIsoDate, isUuid } from "@/lib/helpers";
import type {
  LibraryPersonType,
  LibraryReportKind,
  LibraryReportKindFields,
  LibraryReportQuery,
  LibraryUtilizationView,
} from "./reports-type";

/** The library reports' constants. Reads live under `LIBRARY_QUERY_MODULE`. */
export const LIBRARY_REPORTS_RESOURCE = "reports";

/** The filters each kind takes, and its default period (`reports/serializers.py`), in tab order. */
export const LIBRARY_REPORT_KIND_FIELDS: Record<LibraryReportKind, LibraryReportKindFields> = {
  circulation: { defaultDays: 30, borrower: true, view: false },
  overdue: { defaultDays: null, borrower: true, view: false },
  utilization: { defaultDays: 30, borrower: false, view: true },
  "stock-audit": { defaultDays: 365, borrower: false, view: false },
};
export const LIBRARY_REPORT_KINDS = Object.keys(LIBRARY_REPORT_KIND_FIELDS) as LibraryReportKind[];

const MEMBER_TYPE_SET: Record<LibraryPersonType, true> = { student: true, staff: true };
export const LIBRARY_MEMBER_TYPES = Object.keys(MEMBER_TYPE_SET) as LibraryPersonType[];

const VIEW_SET: Record<LibraryUtilizationView, true> = {
  most_issued: true,
  least_issued: true,
  idle: true,
};
export const LIBRARY_UTILIZATION_VIEWS = Object.keys(VIEW_SET) as LibraryUtilizationView[];
/** The server's own default. */
export const DEFAULT_UTILIZATION_VIEW: LibraryUtilizationView = "most_issued";

const isDateOrEmpty = (value: string) => value === "" || isIsoDate(value);
const isUuidOrEmpty = (value: string) => value === "" || isUuid(value);

/** The form's URL filters (`useDataGridUrlState`). A blank kind is the first one the viewer may
 * read, and a blank date the server's default period. */
export const LIBRARY_REPORT_URL_FILTERS = {
  kind: {
    default: "",
    isValid: (value: string) => Object.hasOwn(LIBRARY_REPORT_KIND_FIELDS, value),
  },
  from: { default: "", isValid: isDateOrEmpty },
  to: { default: "", isValid: isDateOrEmpty },
  campus: { default: "", isValid: isUuidOrEmpty },
  category: { default: "", isValid: isUuidOrEmpty },
  class: { default: "", isValid: isUuidOrEmpty },
  member: { default: "", isValid: (value: string) => Object.hasOwn(MEMBER_TYPE_SET, value) },
  view: {
    default: DEFAULT_UTILIZATION_VIEW,
    isValid: (value: string) => Object.hasOwn(VIEW_SET, value),
  },
};
/** The report keeps the server's row order, and its columns change with the kind. */
export const LIBRARY_REPORT_NO_IDS: readonly string[] = [];
export const LIBRARY_REPORT_NO_SORTING: { id: string; desc: boolean }[] = [];

export const LIBRARY_REPORT_QUERY_FIELDS: ReadonlyArray<
  readonly [Exclude<keyof LibraryReportQuery, "kind">, string]
> = [
  ["startDate", "start_date"],
  ["endDate", "end_date"],
  ["campusId", "campus_id"],
  ["categoryId", "category_id"],
  ["classId", "class_id"],
  ["memberType", "member_type"],
  ["view", "view"],
];

export const LIBRARY_REPORT_FILENAME_PREFIX = "library-report";
