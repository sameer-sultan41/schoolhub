import type { PermissionKey } from "@schoolhub/types";

import {
  asUser,
  stubCertificates,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { Services } from "@/services";
import {
  issuedCertificate,
  renderJob,
} from "@/services/modules/certificate-registry/__tests__/certificate-registry-fixtures";
import { CURRENT_SESSION } from "@/test-fixtures/academics";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";

/** Shared setup for every test that shows an issued certificate; each file keeps its own
 * `jest.mock` calls (hoisting). */

export const issueDocument = mocked(Services.certificateRegistry.issueDocument);
export const bulkIssueDocuments = mocked(Services.certificateRegistry.bulkIssueDocuments);
export const fetchCertificatePage = mocked(Services.certificateRegistry.fetchCertificatePage);
export const fetchCertificate = mocked(Services.certificateRegistry.fetchCertificate);
export const fetchCertificateDownloadUrl = mocked(
  Services.certificateRegistry.fetchCertificateDownloadUrl,
);
export const renderCertificate = mocked(Services.certificateRegistry.renderCertificate);
export const issueDuplicate = mocked(Services.certificateRegistry.issueDuplicate);
export const revokeCertificate = mocked(Services.certificateRegistry.revokeCertificate);
export const fetchJob = mocked(Services.jobs.fetchJob);
export const fetchSchoolSettings = mocked(Services.schoolSettings.fetchSchoolSettings);
export const fetchAcademicSessions = mocked(Services.schoolOrganization.fetchAcademicSessions);

export const REGISTRY_URL = "/certificates/registry";

export const REGISTRY_VIEWER: PermissionKey[] = [
  "certificates.document.view",
  "school.settings.view",
];
export const ISSUER: PermissionKey[] = [...REGISTRY_VIEWER, "certificates.certificate.issue"];
export const REVOKER: PermissionKey[] = [...REGISTRY_VIEWER, "certificates.certificate.revoke"];
export const REGISTRAR: PermissionKey[] = [...ISSUER, "certificates.certificate.revoke"];

/** The `beforeEach`: someone who may do everything, one certificate with its PDF, a school in
 * Karachi, and every read answered. */
export function stubRegistry(url = REGISTRY_URL) {
  stubCertificates(url);
  window.sessionStorage.clear();
  asUser(REGISTRAR);
  fetchCertificatePage.mockResolvedValue(numberedPage([issuedCertificate()]));
  fetchCertificate.mockResolvedValue(issuedCertificate());
  fetchCertificateDownloadUrl.mockResolvedValue("https://files.test/a.pdf");
  fetchJob.mockResolvedValue(renderJob());
  fetchAcademicSessions.mockResolvedValue([CURRENT_SESSION]);
  fetchSchoolSettings.mockResolvedValue({ timezone: "Asia/Karachi" } as Awaited<
    ReturnType<typeof Services.schoolSettings.fetchSchoolSettings>
  >);
}
