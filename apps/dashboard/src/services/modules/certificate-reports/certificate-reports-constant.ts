import { isIsoDate, isUuid } from "@/lib/helpers";
import { CERTIFICATE_CATEGORIES } from "@/services/modules/certificates/certificates-constant";
import { PDF_ROW_LIMIT } from "@/services/shared/report-export";
import type {
  CertificateReportFormValues,
  CertificateReportKind,
  CertificateReportKindConfig,
  CertificateReportQuery,
} from "./certificate-reports-type";

/** The certificate reports' constants. Their queries live under `CERTIFICATES_QUERY_MODULE`, so
 * issuing, approving or revoking makes a report read again. */
export const CERTIFICATE_REPORT_RESOURCE = "report";

/** Mirrors `builders.MAX_REPORT_RANGE_DAYS` (inclusive); the server checks the range again. */
export const CERTIFICATE_REPORT_MAX_RANGE_DAYS = 366;
/** Mirrors `builders.SYNCHRONOUS_ROW_LIMIT`, which is the PDF limit: a larger report is built as
 * a file, and never as a PDF. */
export const CERTIFICATE_REPORT_INLINE_ROW_LIMIT = PDF_ROW_LIMIT;
/** A range report opens on this many days, today included. */
export const CERTIFICATE_REPORT_DEFAULT_RANGE_DAYS = 30;

/** The kinds in the tabs' order. The keys are the API's (`reports/viewset.py`). */
export const CERTIFICATE_REPORT_CONFIG: Record<CertificateReportKind, CertificateReportKindConfig> =
  {
    issuance: {
      permission: "certificates.certificate.export",
      range: true,
      issuanceFilters: true,
    },
    "pending-ageing": {
      permission: "certificates.certificate.approve",
      range: false,
      issuanceFilters: false,
    },
    revocations: {
      permission: "certificates.revocation.view",
      range: true,
      issuanceFilters: false,
    },
    "template-usage": {
      permission: "certificates.certificate.export",
      range: true,
      issuanceFilters: false,
    },
  };
export const CERTIFICATE_REPORT_KINDS = Object.keys(
  CERTIFICATE_REPORT_CONFIG,
) as CertificateReportKind[];

const isDateOrEmpty = (value: string) => value === "" || isIsoDate(value);
const isUuidOrEmpty = (value: string) => value === "" || isUuid(value);

/** The form's URL filters (`useDataGridUrlState`). A blank date is the default range. */
export const CERTIFICATE_REPORT_URL_FILTERS: Record<
  keyof CertificateReportFormValues,
  { default: string; isValid: (value: string) => boolean }
> = {
  from: { default: "", isValid: isDateOrEmpty },
  to: { default: "", isValid: isDateOrEmpty },
  type: {
    default: "",
    isValid: (value) => (CERTIFICATE_CATEGORIES as readonly string[]).includes(value),
  },
  class: { default: "", isValid: isUuidOrEmpty },
  section: { default: "", isValid: isUuidOrEmpty },
  issued_by: { default: "", isValid: isUuidOrEmpty },
};

/** The tables keep the server's order, and their columns change with the kind. */
export const CERTIFICATE_REPORT_SORTABLE_IDS: readonly string[] = [];
export const CERTIFICATE_REPORT_DEFAULT_SORTING: { id: string; desc: boolean }[] = [];
export const CERTIFICATE_REPORT_HIDEABLE_IDS: readonly string[] = [];

/** `CertificateReportQuery` key -> the API's parameter; `kind` is in the path. */
export const CERTIFICATE_REPORT_QUERY_FIELDS: ReadonlyArray<
  readonly [Exclude<keyof CertificateReportQuery, "kind">, string]
> = [
  ["startDate", "start_date"],
  ["endDate", "end_date"],
  ["category", "certificate_type"],
  ["classId", "class_id"],
  ["sectionId", "section_id"],
  ["issuedBy", "issued_by"],
];

export const CERTIFICATE_REPORT_FILENAME_PREFIX = "certificates";
