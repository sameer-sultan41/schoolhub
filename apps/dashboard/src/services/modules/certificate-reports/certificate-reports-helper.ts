import { copyMappedFields } from "@/lib/helpers";
import { CERTIFICATE_CATEGORIES } from "@/services/modules/certificates/certificates-constant";
import { inclusiveDays } from "@/services/modules/hr-reports/hr-reports-helper";
import { shiftIsoDate } from "@/services/modules/student-attendance/student-attendance-helper";
import type { ReportFormat } from "@/services/shared/report-export";
import {
  CERTIFICATE_REPORT_CONFIG,
  CERTIFICATE_REPORT_DEFAULT_RANGE_DAYS,
  CERTIFICATE_REPORT_FILENAME_PREFIX,
  CERTIFICATE_REPORT_MAX_RANGE_DAYS,
  CERTIFICATE_REPORT_QUERY_FIELDS,
} from "./certificate-reports-constant";
import type {
  CertificateReportFormValues,
  CertificateReportKind,
  CertificateReportProblem,
  CertificateReportQuery,
} from "./certificate-reports-type";

export function isCertificateReportKind(value: string): value is CertificateReportKind {
  return Object.hasOwn(CERTIFICATE_REPORT_CONFIG, value);
}

/** The dates the form shows and sends: the URL's, else the last 30 days with `today`. */
export function certificateReportDates(
  { from, to }: Pick<CertificateReportFormValues, "from" | "to">,
  today: string,
): { from: string; to: string } {
  return {
    from: from || shiftIsoDate(today, 1 - CERTIFICATE_REPORT_DEFAULT_RANGE_DAYS),
    to: to || today,
  };
}

/** Why the form can't run yet, or `null` when it can. `values` holds the dates in effect. */
export function certificateReportProblem(
  kind: CertificateReportKind,
  { from, to }: Pick<CertificateReportFormValues, "from" | "to">,
): CertificateReportProblem | null {
  if (!CERTIFICATE_REPORT_CONFIG[kind].range) return null;
  if (to < from) return "rangeOrder";
  return inclusiveDays(from, to) > CERTIFICATE_REPORT_MAX_RANGE_DAYS ? "rangeTooLong" : null;
}

const orUndefined = (value: string) => (value === "" ? undefined : value);

/** The report the form describes, with only the filters its kind takes. */
export function toCertificateReportQuery(
  kind: CertificateReportKind,
  values: CertificateReportFormValues,
): CertificateReportQuery {
  const { range, issuanceFilters } = CERTIFICATE_REPORT_CONFIG[kind];
  return {
    kind,
    ...(range && { startDate: values.from, endDate: values.to }),
    ...(issuanceFilters && {
      category: CERTIFICATE_CATEGORIES.find((category) => category === values.type),
      classId: orUndefined(values.class),
      sectionId: orUndefined(values.section),
      issuedBy: orUndefined(values.issued_by),
    }),
  };
}

/** The report's query string (and the export's body, with its `format`). */
export function toCertificateReportParams(query: CertificateReportQuery): Record<string, string> {
  const params: Record<string, string> = {};
  copyMappedFields(query, CERTIFICATE_REPORT_QUERY_FIELDS, (value) => value !== undefined, params);
  return params;
}

/** Whether two runs of one report send the same filters. */
export function isSameCertificateReport(
  a: CertificateReportQuery,
  b: CertificateReportQuery,
): boolean {
  return (
    a.kind === b.kind &&
    JSON.stringify(toCertificateReportParams(a)) === JSON.stringify(toCertificateReportParams(b))
  );
}

/** The downloaded file's name, e.g. `certificates-issuance-2026-12-01.xlsx`. */
export function certificateReportFilename(
  { kind, startDate }: CertificateReportQuery,
  format: ReportFormat,
): string {
  const name = [CERTIFICATE_REPORT_FILENAME_PREFIX, kind, startDate].filter(Boolean).join("-");
  return `${name}.${format}`;
}
