/**
 * The certificates-documents paths (`apps/api/apps/certificates_documents`), spread into
 * `endpoints` (`./endpoints`); split out so that file stays under the 400-line cap.
 */

/** The colon-actions on one template: put it in use, start its next version, render a sample. */
export type CertificateTemplateAction = "activate" | "new-version" | "preview";

export const certificatesEndpoints = {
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
