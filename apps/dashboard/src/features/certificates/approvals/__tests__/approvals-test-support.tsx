import type { PermissionKey } from "@schoolhub/types";
import { screen, within } from "@testing-library/react";

import {
  asUser,
  renderScreen,
  stubCertificates,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { Services, type CertificateApprovalRow } from "@/services";
import {
  approvalStep,
  certificateApprovalRow,
  certificateDocument,
  OTHER_DOCUMENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";

import { ApprovalsScreen } from "../approvals-screen";

/** Shared setup for the approval tests; each file keeps its own `jest.mock` calls (hoisting). */

const documents = Services.certificateDocuments;
export const fetchWaitingDocumentPage = mocked(documents.fetchWaitingDocumentPage);
export const fetchWaitingDocument = mocked(documents.fetchWaitingDocument);
export const previewWaitingDocument = mocked(documents.previewWaitingDocument);
export const approveDocument = mocked(documents.approveDocument);
export const rejectDocument = mocked(documents.rejectDocument);
export const bulkApproveDocuments = mocked(documents.bulkApproveDocuments);

export const APPROVALS_URL = "/certificates/approvals";
/** An approver who holds nothing else, not even the document or template view keys. */
export const APPROVER: PermissionKey[] = ["certificates.certificate.approve"];

export const FIRST = "Good character for Ayesha Khan";
export const SECOND = "Good character for Zain Ali";
export const FIRST_ROW = certificateApprovalRow();
export const SECOND_ROW = certificateApprovalRow({
  id: OTHER_DOCUMENT_ID,
  subject_name: "Zain Ali",
  current_level: 2,
});

export function stubApprovals(url = APPROVALS_URL) {
  stubCertificates(url);
  asUser(APPROVER);
  fetchWaitingDocumentPage.mockResolvedValue(numberedPage([FIRST_ROW]));
  fetchWaitingDocument.mockResolvedValue(
    certificateDocument({ status: "pending_approval", approvals: [approvalStep()] }),
  );
}

/** The whole screen, once the queue shows `rows`. */
export async function openApprovals(rows: CertificateApprovalRow[] = [FIRST_ROW]) {
  fetchWaitingDocumentPage.mockResolvedValue(numberedPage(rows));
  const user = await renderScreen(<ApprovalsScreen />);
  if (rows[0]) await screen.findByText(rows[0].subject_name);
  return user;
}

/** Opens the first document's sheet from its row; the sheet, once it has loaded. */
export async function openWaitingSheet() {
  const user = await openApprovals();
  await user.click(screen.getByRole("button", { name: `Open ${FIRST}` }));
  const sheet = within(await screen.findByRole("dialog"));
  await sheet.findByText("Imran Khan");
  return { user, sheet };
}
