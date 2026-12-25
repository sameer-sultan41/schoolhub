import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock every certificates test shares: each test file's `jest.mock`
 * factory reaches it through `jest.requireActual`. */
export function certificatesServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    files: ["uploadFile"],
    certificates: [
      "fetchTemplatePage",
      "fetchActiveTemplates",
      "fetchTemplate",
      "fetchActiveVersion",
      "createTemplate",
      "updateTemplate",
      "activateTemplate",
      "startNewVersion",
      "deactivateTemplate",
      "previewTemplate",
      "fetchStarters",
      "fetchMergeFields",
      "fetchApproverRoles",
      "draftTemplateWithAi",
      "fetchCertificateSettings",
      "updateCertificateSettings",
    ],
    certificateDocuments: [
      "fetchDocumentPage",
      "fetchDocument",
      "createDocument",
      "updateDocument",
      "previewDocument",
      "cancelDocument",
      "submitDocument",
      "bulkSubmitDocuments",
      "bulkGenerateDocuments",
      "fetchWaitingDocumentPage",
      "fetchWaitingDocument",
      "previewWaitingDocument",
      "approveDocument",
      "rejectDocument",
      "bulkApproveDocuments",
      "fetchEligibleApprovers",
      "reassignDocument",
    ],
    jobs: ["fetchJob"],
    students: ["fetchStudentsPage", "fetchStudentById"],
    staff: ["fetchStaffPage", "fetchStaffById"],
    schoolOrganization: ["fetchClasses", "fetchSections"],
    dashboard: ["fetchDepartments"],
  });
}
