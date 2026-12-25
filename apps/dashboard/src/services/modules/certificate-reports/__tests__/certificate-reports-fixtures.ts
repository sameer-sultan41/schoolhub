import type { BackgroundJobRecord, JobStatus } from "@/services/modules/jobs/jobs-service";
import type { CertificateReportRows } from "../certificate-reports-type";

export const REPORT_JOB_ID = "7a000000-0000-4000-8000-000000000001";
export const ISSUER_USER_ID = "7a000000-0000-4000-8000-000000000002";
export const REPORT_CLASS_ID = "7a000000-0000-4000-8000-000000000003";
export const REPORT_SECTION_ID = "7a000000-0000-4000-8000-000000000004";

type Row<K extends keyof CertificateReportRows> = CertificateReportRows[K];

export function issuanceRow(overrides: Partial<Row<"issuance">> = {}): Row<"issuance"> {
  return {
    serial_number: "CHR/2026-27/00042",
    certificate_type: "character_certificate",
    holder_name: "Ayesha Khan",
    issued_on: "2026-12-20",
    issued_by: "Sana Malik",
    is_duplicate: false,
    status: "issued",
    ...overrides,
  };
}

export function pendingRow(overrides: Partial<Row<"pending-ageing">> = {}): Row<"pending-ageing"> {
  return {
    template_name: "Good character",
    certificate_type: "character_certificate",
    holder_name: "Hamza Ali",
    current_level: 1,
    level_count: 2,
    submitted_on: "2026-12-10",
    days_waiting: 11,
    ...overrides,
  };
}

export function revocationRow(overrides: Partial<Row<"revocations">> = {}): Row<"revocations"> {
  return {
    serial_number: "CHR/2026-27/00007",
    certificate_type: "character_certificate",
    holder_name: "Bilal Ahmed",
    issued_on: "2026-11-30",
    revoked_on: "2026-12-15",
    revoked_by: "Omar Raza",
    reason: "Printed with the wrong class.",
    ...overrides,
  };
}

export function templateUsageRow(
  overrides: Partial<Row<"template-usage">> = {},
): Row<"template-usage"> {
  return {
    template_name: "Good character",
    template_code: "CHAR",
    certificate_type: "character_certificate",
    locale: "",
    version: 3,
    generated_count: 14,
    issued_count: 9,
    ...overrides,
  };
}

/** A report's job; `error` is raw exception text the dashboard must not show. */
export function reportJob(status: JobStatus): BackgroundJobRecord {
  return {
    id: REPORT_JOB_ID,
    job_type: "certificates.report-export",
    status,
    progress: status === "succeeded" ? 100 : 40,
    result: status === "succeeded" ? { result_file_id: "file-1", rows: 2400, format: "csv" } : null,
    error: status === "failed" ? "Traceback: storage down" : null,
    created_at: "2026-12-20T09:00:00Z",
    started_at: status === "queued" ? null : "2026-12-20T09:00:01Z",
  };
}
