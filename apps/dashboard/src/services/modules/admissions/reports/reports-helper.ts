import { ApiError } from "@schoolhub/api-client";

import { copyMappedFields } from "@/lib/helpers";
import { ENQUIRY_SOURCES } from "@/services/modules/admissions/enquiries/enquiries-constant";
import type { EnquirySource } from "@/services/modules/admissions/enquiries/enquiries-type";
import {
  ADMISSION_REPORT_FILENAME_PREFIX,
  ADMISSION_REPORT_KIND_FIELDS,
  ADMISSION_REPORT_QUERY_FIELDS,
  ADMISSION_REPORT_ROW_LIMIT_META_KEY,
  ADMISSION_REPORT_STAGES,
} from "./reports-constant";
import type {
  AdmissionReportFormValues,
  AdmissionReportKind,
  AdmissionReportQuery,
  ReportFormat,
} from "./reports-type";

export function isAdmissionReportKind(value: string): value is AdmissionReportKind {
  return Object.hasOwn(ADMISSION_REPORT_KIND_FIELDS, value);
}

const isEnquirySource = (value: string): value is EnquirySource =>
  (ENQUIRY_SOURCES as readonly string[]).includes(value);

/**
 * The report the form describes, or `null` while it can't be run (an unknown kind, a range that
 * ends before it starts). Only the inputs the kind takes are kept, so a link carried over from
 * another kind never sends a filter the server refuses.
 */
export function toAdmissionReportQuery(
  values: AdmissionReportFormValues,
): AdmissionReportQuery | null {
  if (!isAdmissionReportKind(values.kind)) return null;
  const fields = ADMISSION_REPORT_KIND_FIELDS[values.kind];
  if (fields.dates && values.from !== "" && values.to !== "" && values.to < values.from) {
    return null;
  }
  const pick = (enabled: boolean, value: string) => (enabled && value !== "" ? value : undefined);
  const stages = fields.stage === null ? [] : ADMISSION_REPORT_STAGES[fields.stage];
  return {
    kind: values.kind,
    campaignId: pick(true, values.campaign),
    academicSessionId: pick(true, values.session),
    campusId: pick(true, values.campus),
    classId: pick(true, values.class),
    source: fields.source && isEnquirySource(values.source) ? values.source : undefined,
    stage: stages.includes(values.stage) ? values.stage : undefined,
    dateFrom: pick(fields.dates, values.from),
    dateTo: pick(fields.dates, values.to),
  };
}

/**
 * The blanks a change to `kind` writes: every filter the new kind does not take, and a stage
 * outside its enum, so the URL never keeps a filter the report ignores.
 */
export function admissionReportKindResets(
  kind: string,
  stage: string,
): Partial<AdmissionReportFormValues> {
  if (!isAdmissionReportKind(kind)) return {};
  const fields = ADMISSION_REPORT_KIND_FIELDS[kind];
  const stages = fields.stage === null ? [] : ADMISSION_REPORT_STAGES[fields.stage];
  return {
    ...(fields.dates ? {} : { from: "", to: "" }),
    ...(fields.source ? {} : { source: "" }),
    ...(stages.includes(stage) ? {} : { stage: "" }),
  };
}

/** The report's query string (and the export's body, with its `format`); the kind is the path. */
export function toAdmissionReportParams(query: AdmissionReportQuery): Record<string, string> {
  const params: Record<string, string> = {};
  copyMappedFields(query, ADMISSION_REPORT_QUERY_FIELDS, (value) => value !== undefined, params);
  return params;
}

/**
 * The inline ceiling a too-large report was refused at (`meta.row_limit` on the 422), or `null`
 * for any other error: that one is shown as an error, this one as an offer to export.
 */
export function admissionReportRowLimit(error: unknown): number | null {
  if (!(error instanceof ApiError) || error.status !== 422) return null;
  const limit = error.meta[ADMISSION_REPORT_ROW_LIMIT_META_KEY];
  return typeof limit === "number" ? limit : null;
}

/** The downloaded file's name hint, e.g. `admissions-report-funnel-2027-03-31.csv`. */
export function admissionReportFilename(query: AdmissionReportQuery, format: ReportFormat): string {
  const date = query.dateTo === undefined ? "" : `-${query.dateTo}`;
  return `${ADMISSION_REPORT_FILENAME_PREFIX}-${query.kind}${date}.${format}`;
}
