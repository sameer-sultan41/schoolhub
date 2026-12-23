import { servicesMock } from "@/test-fixtures/services-mock";

/** The `@/services` mock the certificate-template tests share: each test file's `jest.mock`
 * factory reaches it through `jest.requireActual`. */
export function certificatesServicesMock() {
  return servicesMock({
    auth: ["fetchCurrentUser"],
    files: ["uploadFile"],
    certificates: [
      "fetchTemplatePage",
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
  });
}
