import { copyMappedFields } from "@/lib/helpers";
import {
  DEFAULT_UTILIZATION_VIEW,
  LIBRARY_MEMBER_TYPES,
  LIBRARY_REPORT_FILENAME_PREFIX,
  LIBRARY_REPORT_KIND_FIELDS,
  LIBRARY_REPORT_QUERY_FIELDS,
  LIBRARY_UTILIZATION_VIEWS,
} from "./reports-constant";
import type {
  LibraryReportFormValues,
  LibraryReportKind,
  LibraryReportQuery,
  ReportFormat,
} from "./reports-type";

/** The library reports' pure helpers: plain data in, plain data out. */

/** Whether the dates are ones the server takes: both or neither, in order. */
export function isReportPeriodValid(from: string, to: string): boolean {
  if (from === "" || to === "") return from === to;
  return from <= to;
}

/** The report the form describes, whether or not its dates can be sent. Only the filters the
 * kind takes are kept: the server refuses a filter it does not know. */
export function describeLibraryReport(
  kind: LibraryReportKind,
  values: LibraryReportFormValues,
): LibraryReportQuery {
  const fields = LIBRARY_REPORT_KIND_FIELDS[kind];
  const hasDates = fields.defaultDays !== null;
  const pick = (enabled: boolean, value: string) => (enabled && value !== "" ? value : undefined);
  return {
    kind,
    startDate: pick(hasDates, values.from),
    endDate: pick(hasDates, values.to),
    campusId: pick(true, values.campus),
    categoryId: pick(true, values.category),
    classId: pick(fields.borrower, values.class),
    memberType: fields.borrower
      ? LIBRARY_MEMBER_TYPES.find((type) => type === values.member)
      : undefined,
    view: fields.view ? LIBRARY_UTILIZATION_VIEWS.find((view) => view === values.view) : undefined,
  };
}

/** `describeLibraryReport`, or `null` while its dates can't be sent. */
export function toLibraryReportQuery(
  kind: LibraryReportKind,
  values: LibraryReportFormValues,
): LibraryReportQuery | null {
  const hasDates = LIBRARY_REPORT_KIND_FIELDS[kind].defaultDays !== null;
  if (hasDates && !isReportPeriodValid(values.from, values.to)) return null;
  return describeLibraryReport(kind, values);
}

/** The blanks a change of kind writes, so the URL never keeps a filter the report ignores. */
export function libraryReportKindResets(kind: LibraryReportKind): Partial<LibraryReportFormValues> {
  const fields = LIBRARY_REPORT_KIND_FIELDS[kind];
  return {
    ...(fields.defaultDays === null ? { from: "", to: "" } : {}),
    ...(fields.borrower ? {} : { class: "", member: "" }),
    ...(fields.view ? {} : { view: DEFAULT_UTILIZATION_VIEW }),
  };
}

/** The report's query string, and its export's body beside the `format`. */
export function toLibraryReportParams(query: LibraryReportQuery): Record<string, string> {
  const params: Record<string, string> = {};
  copyMappedFields(query, LIBRARY_REPORT_QUERY_FIELDS, (value) => value !== undefined, params);
  return params;
}

export function libraryReportFilename(query: LibraryReportQuery, format: ReportFormat): string {
  const date = query.endDate === undefined ? "" : `-${query.endDate}`;
  return `${LIBRARY_REPORT_FILENAME_PREFIX}-${query.kind}${date}.${format}`;
}

/** A server share ("0.0525") as a percentage in the viewer's locale ("5.25%"). Display only. */
export function formatShare(locale: string, share: string): string {
  return new Intl.NumberFormat(locale, { style: "percent", maximumFractionDigits: 2 }).format(
    Number(share),
  );
}

/** The kind the URL names when the viewer may read it, else the first one they may. */
export function pickReportKind(
  value: string,
  readable: readonly LibraryReportKind[],
): LibraryReportKind | undefined {
  return readable.find((kind) => kind === value) ?? readable[0];
}
