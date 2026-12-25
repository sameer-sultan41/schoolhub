import type { CertificateTemplateRow } from "@/services";
import type {
  CertificateApprovalRow,
  CertificateApprovalStep,
  CertificateBulkOutcome,
  CertificateDocument,
  CertificateDocumentRow,
} from "@/services/modules/certificate-documents/certificate-documents-type";
import { certificateTemplateRow } from "@/services/modules/certificates/__tests__/certificates-fixtures";
import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";

// UUID-shaped, like every id the server sends.
export const DOCUMENT_ID = "d1a2b3c4-0000-4000-8000-000000000001";
export const OTHER_DOCUMENT_ID = "d1a2b3c4-0000-4000-8000-000000000002";
export const STUDENT_ID = "51a2b3c4-0000-4000-8000-000000000001";
export const STAFF_ID = "5fa2b3c4-0000-4000-8000-000000000001";
export const JOB_ID = "10a2b3c4-0000-4000-8000-000000000001";

type MergeField = NonNullable<CertificateTemplateRow["merge_fields"]>[number];

function field(key: string, label: string, required = true): MergeField {
  const source = key.startsWith("manual.") ? "manual" : "record";
  return { key, label, source, required, requester_may_fill: false };
}

/** An active character certificate with two record fields and two the office types. */
export const DOCUMENT_TEMPLATE = certificateTemplateRow({
  status: "active",
  merge_fields: [
    field("student.full_name", "Student name"),
    field("student.father_name", "Father's name"),
    field("manual.conduct", "Conduct"),
    field("manual.remarks", "Remarks", false),
    field("document.purpose", "Purpose"),
  ],
});

/** The office's own draft, nothing missing. */
export function certificateDocumentRow(
  overrides: Partial<CertificateDocumentRow> = {},
): CertificateDocumentRow {
  return {
    id: DOCUMENT_ID,
    document_template_id: DOCUMENT_TEMPLATE.id,
    template_name: "Good character",
    template_code: "character",
    category: "character_certificate",
    subject_type: "student",
    student_id: STUDENT_ID,
    staff_id: null,
    subject_name: "Ayesha Khan",
    purpose: "Visa application",
    status: "draft",
    requested_in_portal: false,
    missing_fields: [],
    rejection_reason: "",
    cancel_reason: "",
    approved_by: null,
    approved_at: null,
    created_at: "2026-12-10T08:00:00Z",
    updated_at: "2026-12-11T08:00:00Z",
    ...overrides,
  };
}

/** The same document as its own endpoint sends it. */
export function certificateDocument(
  overrides: Partial<CertificateDocument> = {},
): CertificateDocument {
  return {
    ...certificateDocumentRow(),
    merge_data: {
      "student.full_name": "Ayesha Khan",
      "student.father_name": "Imran Khan",
      "manual.conduct": "Excellent",
      "manual.remarks": "",
      "document.purpose": "Visa application",
    },
    preparer_ids: ["user-1"],
    approvals: [],
    ...overrides,
  };
}

/** The document as the approval queue lists it, at the first of its two steps. */
export function certificateApprovalRow(
  overrides: Partial<CertificateApprovalRow> = {},
): CertificateApprovalRow {
  return {
    ...certificateDocumentRow({ status: "pending_approval" }),
    current_level: 1,
    level_count: 2,
    ...overrides,
  };
}

/** The first step of a chain, waiting for one person. */
export function approvalStep(
  overrides: Partial<CertificateApprovalStep> = {},
): CertificateApprovalStep {
  return {
    id: "a1a2b3c4-0000-4000-8000-000000000001",
    level: 1,
    step_kind: "role",
    assignee_role_id: "20101010-0000-4000-8000-000000000001",
    assignee_user_id: "71a2b3c4-0000-4000-8000-000000000001",
    assignee_name: "Sana Malik",
    approver_id: null,
    approver_name: null,
    decision: "pending",
    decided_at: null,
    note: "",
    is_closed: false,
    ...overrides,
  };
}

/** One draft's result in a bulk submission; the API sends no code or message for one it did. */
export function bulkOutcome(overrides: Partial<CertificateBulkOutcome> = {}) {
  return {
    id: DOCUMENT_ID,
    outcome: "pending_approval" as const,
    code: null,
    message: null,
    ...overrides,
  };
}

/** A bulk preparation's job, finished with two drafts and nobody left out. */
export function bulkJob(overrides: Partial<BackgroundJobRecord> = {}): BackgroundJobRecord {
  return {
    id: JOB_ID,
    job_type: "certificates.bulk_generate",
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    status: "succeeded",
    progress: 100,
    result: { total: 2, generated: 2, failed: 0, failures: [] },
    error: null,
    ...overrides,
  };
}
