import type { ApiSchemas } from "@schoolhub/api-client";
import type { PermissionKey } from "@schoolhub/types";

import type { CertificateCategory } from "@/services/modules/certificates/certificates-type";

/** Each report and its row, the generated wire shapes (ADR-0017). A row names no kind, so the
 * service adds it to the run. */
export interface CertificateReportRows {
  issuance: ApiSchemas["IssuanceReportRow"];
  "pending-ageing": ApiSchemas["PendingAgeingReportRow"];
  revocations: ApiSchemas["RevocationReportRow"];
  "template-usage": ApiSchemas["TemplateUsageReportRow"];
}
export type CertificateReportKind = keyof CertificateReportRows;

/** What one kind needs and takes. */
export interface CertificateReportKindConfig {
  /** The one key that runs, exports and downloads it. */
  permission: PermissionKey;
  /** Covers a range of days, both required. */
  range: boolean;
  /** Narrowed by category, class, section and issuer. */
  issuanceFilters: boolean;
}

/** A report's filters: only those its kind takes are set. Dates are `YYYY-MM-DD`. */
export interface CertificateReportQuery {
  kind: CertificateReportKind;
  startDate?: string;
  endDate?: string;
  category?: CertificateCategory;
  classId?: string;
  sectionId?: string;
  /** A user id, not a staff id. */
  issuedBy?: string;
}

/** A report small enough to come back inline, told apart by `kind`. */
export type InlineCertificateReport = {
  [K in CertificateReportKind]: { kind: K; rows: CertificateReportRows[K][] };
}[CertificateReportKind];

/** A report too large to return inline: the server builds it as a CSV job instead. */
export interface QueuedCertificateReport {
  jobId: string;
}
export type CertificateReportRun = InlineCertificateReport | QueuedCertificateReport;

/** The form as the URL holds it (`CERTIFICATE_REPORT_URL_FILTERS`), blanks as `""`. */
export interface CertificateReportFormValues {
  from: string;
  to: string;
  type: string;
  class: string;
  section: string;
  issued_by: string;
}

/** Why the form can't run yet. */
export type CertificateReportProblem = "rangeOrder" | "rangeTooLong";
