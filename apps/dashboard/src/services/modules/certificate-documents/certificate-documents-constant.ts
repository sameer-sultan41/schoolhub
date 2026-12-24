import {
  CERTIFICATE_CATEGORIES,
  CERTIFICATE_SUBJECT_TYPES,
} from "@/services/modules/certificates/certificates-constant";
import type { CertificateSubjectType } from "@/services/modules/certificates/certificates-type";
import type {
  CertificateBulkTarget,
  CertificateDocumentPageQuery,
  CertificateDocumentStatus,
} from "./certificate-documents-type";

/** The prepared documents' constants. Their queries live under `CERTIFICATES_QUERY_MODULE`, so one
 * write refreshes the list and the open document together. */

export const CERTIFICATE_DOCUMENTS_RESOURCE = "documents";
/** One document in full, under its own key: a list row has no printed values or steps. */
export const CERTIFICATE_DOCUMENT_DETAIL_RESOURCE = "document";
/** The documents waiting for the viewer: the queue, and one of them read through it. */
export const CERTIFICATE_APPROVALS_RESOURCE = "approvals";
export const CERTIFICATE_APPROVAL_DETAIL_RESOURCE = "approval";
export const CERTIFICATE_ELIGIBLE_APPROVERS_RESOURCE = "eligible-approvers";
/** Its own module, so refreshing the certificates lists never polls a finished job again. */
export const CERTIFICATE_JOBS_MODULE = "certificate-jobs";
export const CERTIFICATE_DOCUMENTS_ACTIONS_COLUMN_ID = "actions";

/** The most documents one bulk action takes (`bulk/outcomes.py`), and the longest list page. */
export const CERTIFICATE_BULK_MAX = 100;

/** Column id -> `?ordering=` field (`GeneratedDocumentViewSet.ordering_fields`). */
export const CERTIFICATE_DOCUMENTS_SORT_FIELD: Record<string, string> = {
  status: "status",
  createdAt: "created_at",
  updatedAt: "updated_at",
};
export const CERTIFICATE_DOCUMENTS_SORTABLE_IDS = Object.keys(CERTIFICATE_DOCUMENTS_SORT_FIELD);
export const CERTIFICATE_DOCUMENTS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "createdAt", desc: true },
];

/** The queue's columns (`CertificateApprovalViewSet.ordering_fields`). */
export const CERTIFICATE_APPROVALS_SORT_FIELD: Record<string, string> = {
  createdAt: "created_at",
};
export const CERTIFICATE_APPROVALS_SORTABLE_IDS = Object.keys(CERTIFICATE_APPROVALS_SORT_FIELD);
/** The one that has waited longest first. */
export const CERTIFICATE_APPROVALS_DEFAULT_SORTING: { id: string; desc: boolean }[] = [
  { id: "createdAt", desc: false },
];

/** Every status in the order a document passes through them, keyed so the compiler checks them. */
const STATUS_SET: Record<CertificateDocumentStatus, true> = {
  draft: true,
  pending_approval: true,
  approved: true,
  issued: true,
  rejected: true,
  cancelled: true,
};
export const CERTIFICATE_DOCUMENT_STATUSES = Object.keys(STATUS_SET) as CertificateDocumentStatus[];

/** Who asked for the document: a family in the portal, or the office itself. */
export const CERTIFICATE_DOCUMENT_SOURCES = ["portal", "office"] as const;

const isOneOf = (values: readonly string[]) => (value: string) => values.includes(value);

/** The queue's filters. It has no status one: every document in it is waiting. */
export const CERTIFICATE_APPROVALS_URL_FILTERS = {
  category: { default: "", isValid: isOneOf(CERTIFICATE_CATEGORIES) },
  subject: { default: "", isValid: isOneOf(CERTIFICATE_SUBJECT_TYPES) },
  source: { default: "", isValid: isOneOf(CERTIFICATE_DOCUMENT_SOURCES) },
};
export const CERTIFICATE_DOCUMENTS_URL_FILTERS = {
  status: { default: "", isValid: isOneOf(CERTIFICATE_DOCUMENT_STATUSES) },
  ...CERTIFICATE_APPROVALS_URL_FILTERS,
};

/** A camelCase query key and the list's query param for it. */
export const CERTIFICATE_DOCUMENTS_QUERY_FIELDS: ReadonlyArray<
  readonly [keyof CertificateDocumentPageQuery, string]
> = [
  ["page", "page"],
  ["pageSize", "page_size"],
  ["ordering", "ordering"],
  ["search", "search"],
  ["status", "status"],
  ["category", "category"],
  ["subjectType", "subject_type"],
  ["requestedInPortal", "requested_in_portal"],
];

/** The API's length caps (`documents/services.py`, `documents/serializers.py`, `merge/resolve.py`,
 * and `approvals/services.py` for a decision's note and a rejection's or reassignment's reason). */
export const CERTIFICATE_DOCUMENT_LIMITS = {
  purpose: 300,
  manual: 500,
  cancelReason: 1000,
  decisionNote: 500,
} as const;

/** The merge field that prints the purpose; the API names it `purpose` in a refusal. */
export const CERTIFICATE_PURPOSE_FIELD = "document.purpose";

/** Whom each kind of template can be prepared for in bulk (`bulk/services.py` `SELECTORS`). */
export const CERTIFICATE_BULK_TARGETS: Record<
  CertificateSubjectType,
  readonly CertificateBulkTarget[]
> = {
  student: ["section_id", "class_id", "student_ids"],
  staff: ["department_id", "staff_ids"],
  other: [],
};
