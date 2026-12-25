import { differenceInCalendarDays, endOfMonth, formatISO, parseISO, startOfMonth } from "date-fns";

import { copyMappedFields } from "@/lib/helpers";
import { shiftIsoDate } from "@/services/modules/student-attendance/student-attendance-helper";
import {
  DEFAULT_HR_REPORT_VIEW,
  HR_REPORT_DEFAULT_RANGE_DAYS,
  HR_REPORT_FILENAME_PREFIX,
  HR_REPORT_KIND_FIELDS,
  HR_REPORT_QUERY_FIELDS,
  HR_REPORT_VIEWS,
  LOP_MAX_RANGE_DAYS,
  LOP_QUERY_FIELDS,
} from "./hr-reports-constant";
import type {
  HrAnomaly,
  HrAnomalyEvidence,
  HrReportFormValues,
  HrReportKind,
  HrReportProblem,
  HrReportQuery,
  HrReportRow,
  HrReportRowOf,
  HrReportView,
  LopSummaryQuery,
  ReportFormat,
} from "./hr-reports-type";

/** The hr-reports module's pure helpers. */

export function isHrReportKind(value: string): value is HrReportKind {
  return Object.hasOwn(HR_REPORT_KIND_FIELDS, value);
}

/** The URL's view, or the daily default for anything else. */
export function toHrReportView(value: string): HrReportView {
  return HR_REPORT_VIEWS.find((view) => view === value) ?? DEFAULT_HR_REPORT_VIEW;
}

/** Days from `from` to `to`, both counted (`(end - start).days + 1` on the server). */
export function inclusiveDays(from: string, to: string): number {
  return differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
}

/** The default window: the last `HR_REPORT_DEFAULT_RANGE_DAYS` days, today included. */
export function defaultHrReportRange(today: string): { from: string; to: string } {
  return { from: shiftIsoDate(today, 1 - HR_REPORT_DEFAULT_RANGE_DAYS), to: today };
}

/** The dates the form shows and sends: the URL's, else the default range. A staff history has
 * no default: its range is optional. */
export function effectiveHrReportDates(
  kind: HrReportKind,
  values: Pick<HrReportFormValues, "from" | "to">,
  today: string,
): { from: string; to: string } {
  if (HR_REPORT_KIND_FIELDS[kind].staff) return { from: values.from, to: values.to };
  const range = defaultHrReportRange(today);
  return { from: values.from || range.from, to: values.to || range.to };
}

/** Why the form can't run yet, checked in the serializer's order; `null` when it can. */
export function hrReportProblem(
  kind: HrReportKind,
  values: HrReportFormValues,
  today: string,
): HrReportProblem | null {
  const fields = HR_REPORT_KIND_FIELDS[kind];
  if (fields.staff && values.staffId === "") return "staffMissing";
  const { from, to } = effectiveHrReportDates(kind, values, today);
  if (from === "" && to === "") return null;
  if (from === "" || to === "") return "rangeIncomplete";
  if (to < from) return "rangeOrder";
  if (inclusiveDays(from, to) > fields.maxRangeDays) return "rangeTooLong";
  return null;
}

const orUndefined = (value: string) => (value === "" ? undefined : value);

/** The report the form describes, or `null` while it can't be run (`hrReportProblem`). Only
 * the inputs the kind takes are kept. */
export function toHrReportQuery(
  kind: HrReportKind,
  values: HrReportFormValues,
  today: string,
): HrReportQuery | null {
  if (hrReportProblem(kind, values, today) !== null) return null;
  const fields = HR_REPORT_KIND_FIELDS[kind];
  const { from, to } = effectiveHrReportDates(kind, values, today);
  // One person's history hides the organisation filters, so it must not send them either.
  const orgFilters = !fields.staff;
  return {
    kind,
    startDate: orUndefined(from),
    endDate: orUndefined(to),
    campusId: orgFilters ? orUndefined(values.campusId) : undefined,
    departmentId: orgFilters ? orUndefined(values.departmentId) : undefined,
    designationId: orgFilters ? orUndefined(values.designationId) : undefined,
    leaveTypeId: fields.leaveType ? orUndefined(values.leaveTypeId) : undefined,
    staffId: fields.staff ? values.staffId : undefined,
    view: fields.view ? toHrReportView(values.view) : undefined,
  };
}

/** The report's query string (and the export's body, with its `format`). */
export function toHrReportQueryParams(query: HrReportQuery): Record<string, string> {
  const params: Record<string, string> = {};
  copyMappedFields(query, HR_REPORT_QUERY_FIELDS, (value) => value !== undefined, params);
  return params;
}

/** The `:summarize` body: the report's filters minus `staff` (`HrReportSummaryRequest`). */
export function toHrReportSummaryBody(query: HrReportQuery): Record<string, string> {
  return toHrReportQueryParams({ ...query, staffId: undefined });
}

/** Whether two reports send the same parameters (a re-run of the one on screen). */
export function isSameHrReport(a: HrReportQuery, b: HrReportQuery): boolean {
  return (
    a.kind === b.kind &&
    JSON.stringify(toHrReportQueryParams(a)) === JSON.stringify(toHrReportQueryParams(b))
  );
}

/** The rows of one kind, narrowed on `row.kind`. */
export function hrRowsOfKind<K extends HrReportKind>(
  rows: readonly HrReportRow[],
  kind: K,
): HrReportRowOf<K>[] {
  return rows.filter((row): row is HrReportRowOf<K> => row.kind === kind);
}

/** The downloaded file's name hint, e.g. `hr-report-lop-2026-12-01.xlsx`. */
export function hrReportFilename(query: HrReportQuery, format: ReportFormat): string {
  const date = query.startDate ? `-${query.startDate}` : "";
  return `${HR_REPORT_FILENAME_PREFIX}-${query.kind}${date}.${format}`;
}

/** The LOP screen's default range: the calendar month `today` falls in. */
export function defaultLopRange(today: string): { from: string; to: string } {
  const day = parseISO(today);
  return {
    from: formatISO(startOfMonth(day), { representation: "date" }),
    to: formatISO(endOfMonth(day), { representation: "date" }),
  };
}

/** The LOP summary the form describes, or `null` for a range the API would refuse. */
export function toLopSummaryQuery(
  values: { from: string; to: string; campusId: string },
  today: string,
): LopSummaryQuery | null {
  const range = defaultLopRange(today);
  const from = values.from || range.from;
  const to = values.to || range.to;
  if (to < from || inclusiveDays(from, to) > LOP_MAX_RANGE_DAYS) return null;
  return { startDate: from, endDate: to, campusId: orUndefined(values.campusId) };
}

export function toLopSummaryParams(query: LopSummaryQuery): Record<string, string> {
  const params: Record<string, string> = {};
  copyMappedFields(query, LOP_QUERY_FIELDS, (value) => value !== undefined, params);
  return params;
}

const asNumber = (value: unknown): number => (typeof value === "number" ? value : 0);
const asStrings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/** An anomaly's evidence, narrowed on its rule: a missing figure reads as 0, a missing list as
 * empty, so a changed payload shows less rather than breaking the panel. */
export function hrAnomalyEvidence({ rule, evidence }: HrAnomaly): HrAnomalyEvidence {
  switch (rule) {
    case "adjacent_weekend_sick":
      return {
        rule,
        sickDays: asNumber(evidence.sick_days),
        adjacentDays: asNumber(evidence.adjacent_days),
        share: asNumber(evidence.share),
        dates: asStrings(evidence.dates),
      };
    case "pre_holiday_cluster": {
      const leave = Array.isArray(evidence.leave) ? (evidence.leave as unknown[]) : [];
      return {
        rule,
        starts: asNumber(evidence.starts),
        leave: leave.flatMap((item) => {
          if (typeof item !== "object" || item === null) return [];
          const { start_date: startDate, holiday } = item as Record<string, unknown>;
          return typeof startDate === "string" && typeof holiday === "string"
            ? [{ startDate, holiday }]
            : [];
        }),
      };
    }
    case "lateness_outlier":
      return {
        rule,
        lateMarks: asNumber(evidence.late_marks),
        meanLateMinutes: asNumber(evidence.mean_late_minutes),
      };
  }
}
