import type { PermissionKey } from "@schoolhub/types";

import {
  asUser,
  renderScreen,
  stubCertificates,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { Services, type CertificateReportKind } from "@/services";
import {
  issuanceRow,
  reportJob,
} from "@/services/modules/certificate-reports/__tests__/certificate-reports-fixtures";
import { mocked } from "@/test-fixtures/list-screen";

import { CertificateReportsScreen } from "../certificate-reports-screen";

/** Shared setup for the report tests; each file keeps its own `jest.mock` calls (hoisting). */

export const runReport = mocked(Services.certificateReports.runCertificateReport);
export const exportReport = mocked(Services.certificateReports.exportCertificateReport);
export const fetchReportUrl = mocked(Services.certificateReports.fetchCertificateReportDownloadUrl);
export const fetchJob = mocked(Services.jobs.fetchJob);
export const fetchSchoolSettings = mocked(Services.schoolSettings.fetchSchoolSettings);
export const fetchClasses = mocked(Services.schoolOrganization.fetchClasses);
export const fetchSections = mocked(Services.schoolOrganization.fetchSections);
export const searchStaffAccounts = mocked(Services.staff.searchStaffAccounts);

export const EXPORT: PermissionKey = "certificates.certificate.export";
export const APPROVE: PermissionKey = "certificates.certificate.approve";
export const REVOCATIONS: PermissionKey = "certificates.revocation.view";
/** Everything the issuance filters read. */
export const LOOKUPS: PermissionKey[] = [
  "school.class.view",
  "school.section.view",
  "staff.staff.view",
];
export const REPORTER: PermissionKey[] = [
  EXPORT,
  APPROVE,
  REVOCATIONS,
  "school.settings.view",
  ...LOOKUPS,
];

export const DATES = "from=2026-12-01&to=2026-12-21";
export const reportUrl = (kind: CertificateReportKind, query = "") =>
  `/certificates/reports/${kind}${query && `?${query}`}`;

/** The `beforeEach`: someone who may see every report, at a school in Karachi. */
export function stubReports() {
  stubCertificates(reportUrl("issuance"));
  asUser(REPORTER);
  runReport.mockResolvedValue({ kind: "issuance", rows: [issuanceRow()] });
  fetchJob.mockResolvedValue(reportJob("succeeded"));
  fetchReportUrl.mockResolvedValue("https://files.test/report");
  fetchClasses.mockResolvedValue([]);
  fetchSections.mockResolvedValue([]);
  searchStaffAccounts.mockResolvedValue([]);
  fetchSchoolSettings.mockResolvedValue({ timezone: "Asia/Karachi" } as Awaited<
    ReturnType<typeof Services.schoolSettings.fetchSchoolSettings>
  >);
}

export const openReport = (kind: CertificateReportKind) =>
  renderScreen(<CertificateReportsScreen kind={kind} />);
