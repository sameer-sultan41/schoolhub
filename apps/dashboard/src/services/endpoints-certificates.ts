/**
 * The certificates-documents paths (`apps/api/apps/certificates_documents`), spread into
 * `endpoints` (`./endpoints`); split out so that file stays under the 400-line cap.
 */

/** The colon-actions on one template: put it in use, start its next version, render a sample. */
export type CertificateTemplateAction = "activate" | "new-version" | "preview";

/** The colon-actions on one prepared document that `Services.certificateDocuments` calls. */
export type CertificateDocumentAction =
  "preview" | "cancel" | "submit-for-approval" | "approve" | "reject" | "reassign";

/** The colon-actions on one issued certificate. */
export type IssuedCertificateAction = "download" | "render" | "issue-duplicate" | "revoke";

/** The colon-actions a student or guardian has on their own certificate. */
export type MyCertificateAction = "cancel" | "download";

export const certificatesEndpoints = {
  /** `/generated-documents`: a document prepared from a template, before it is issued. */
  certificateDocuments: {
    list: "/generated-documents",
    detail: (id: string) => `/generated-documents/${id}`,
    action: (id: string, action: CertificateDocumentAction) =>
      `/generated-documents/${id}:${action}`,
    bulkSubmit: "/generated-documents:bulk-submit",
    bulkGenerate: "/generated-documents:bulk-generate",
    bulkApprove: "/generated-documents:bulk-approve",
    eligibleApprovers: (id: string) => `/generated-documents/${id}/eligible-approvers`,
  },
  /** `/certificate-approvals`: the documents whose current step the caller can decide. */
  certificateApprovals: {
    list: "/certificate-approvals",
    detail: (id: string) => `/certificate-approvals/${id}`,
    preview: (id: string) => `/certificate-approvals/${id}:preview`,
  },
  /** `/issued-certificates`, and the two calls on a document that put it there. */
  certificateRegistry: {
    list: "/issued-certificates",
    detail: (id: string) => `/issued-certificates/${id}`,
    action: (id: string, action: IssuedCertificateAction) => `/issued-certificates/${id}:${action}`,
    issue: (documentId: string) => `/generated-documents/${documentId}:issue`,
    bulkIssue: "/generated-documents:bulk-issue",
  },
  /** `/my-certificates`: what a student or guardian asked for, or was issued. */
  myCertificates: {
    list: "/my-certificates",
    options: "/my-certificates:options",
    action: (id: string, action: MyCertificateAction) => `/my-certificates/${id}:${action}`,
  },
  /** Anyone checks a certificate by its code, with no session (ADR-0050). */
  certificateVerification: { verify: "/public/certificates:verify" },
  /** `/certificate-reports/{kind}`: run it, build it as a file, and fetch that file's link. */
  certificateReports: {
    run: (kind: string) => `/certificate-reports/${kind}`,
    export: (kind: string) => `/certificate-reports/${kind}:export`,
    download: (kind: string, jobId: string) =>
      `/certificate-reports/${kind}/exports/${jobId}:download`,
  },
  /** `/document-templates`: DELETE on the detail path deactivates, it never removes the row. */
  certificateTemplates: {
    list: "/document-templates",
    detail: (id: string) => `/document-templates/${id}`,
    action: (id: string, action: CertificateTemplateAction) =>
      `/document-templates/${id}:${action}`,
    approverRoles: "/document-templates/approver-roles",
    starters: "/document-template-starters",
    mergeFields: "/certificate-merge-fields",
    /** AI-drafted wording for the editor; it saves nothing. */
    draftWithAi: "/document-templates:draft-with-ai",
  },
  /** The school's one settings object. */
  certificateSettings: "/certificate-settings",
} as const;
