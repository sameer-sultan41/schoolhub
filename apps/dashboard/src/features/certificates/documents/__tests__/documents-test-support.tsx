import type { PermissionKey } from "@schoolhub/types";
import { screen, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";

import {
  asUser,
  openScreen,
  stubCertificates,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import { Services, type CertificateDocument, type CertificateDocumentRow } from "@/services";
import {
  bulkJob,
  certificateDocument,
  certificateDocumentRow,
  DOCUMENT_TEMPLATE,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { certificateTemplate } from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";

import { DocumentsScreen } from "../documents-screen";

/** Shared setup for the document tests; each file keeps its own `jest.mock` calls (hoisting). */

export const fetchDocumentPage = mocked(Services.certificateDocuments.fetchDocumentPage);
export const fetchDocument = mocked(Services.certificateDocuments.fetchDocument);
export const createDocument = mocked(Services.certificateDocuments.createDocument);
export const updateDocument = mocked(Services.certificateDocuments.updateDocument);
export const previewDocument = mocked(Services.certificateDocuments.previewDocument);
export const cancelDocument = mocked(Services.certificateDocuments.cancelDocument);
export const submitDocument = mocked(Services.certificateDocuments.submitDocument);
export const bulkSubmitDocuments = mocked(Services.certificateDocuments.bulkSubmitDocuments);
export const fetchEligibleApprovers = mocked(Services.certificateDocuments.fetchEligibleApprovers);
export const reassignDocument = mocked(Services.certificateDocuments.reassignDocument);
export const bulkGenerateDocuments = mocked(Services.certificateDocuments.bulkGenerateDocuments);
export const fetchActiveTemplates = mocked(Services.certificates.fetchActiveTemplates);
export const fetchTemplate = mocked(Services.certificates.fetchTemplate);
export const fetchJob = mocked(Services.jobs.fetchJob);
export const fetchStudentById = mocked(Services.students.fetchStudentById);
export const fetchStaffById = mocked(Services.staff.fetchStaffById);

export const DOCUMENTS_URL = "/certificates/documents";

export const DOCUMENT_VIEWER: PermissionKey[] = [
  "certificates.document.view",
  "certificates.template.view",
];
export const CAN_REASSIGN: PermissionKey[] = [...DOCUMENT_VIEWER, "certificates.document.reassign"];
/** The office staff who prepare documents. */
export const PREPARER: PermissionKey[] = [...DOCUMENT_VIEWER, "certificates.document.generate"];

/** The `beforeEach` of every document test: a preparer, one draft, and every read answered. */
export function stubDocuments(url = DOCUMENTS_URL) {
  stubCertificates(url);
  asUser(PREPARER);
  fetchDocumentPage.mockResolvedValue(numberedPage([certificateDocumentRow()]));
  fetchDocument.mockResolvedValue(certificateDocument());
  fetchActiveTemplates.mockResolvedValue([DOCUMENT_TEMPLATE]);
  fetchTemplate.mockResolvedValue(
    certificateTemplate({ status: "active", merge_fields: DOCUMENT_TEMPLATE.merge_fields }),
  );
  fetchJob.mockResolvedValue(bulkJob());
}

/** The whole screen, once the list shows `rows`, with `openScreen`'s ways to read it all again. */
export async function openDocumentsScreen(
  rows: CertificateDocumentRow[] = [certificateDocumentRow()],
) {
  fetchDocumentPage.mockResolvedValue(numberedPage(rows));
  const opened = await openScreen(<DocumentsScreen />);
  if (rows[0]) await screen.findByText(rows[0].subject_name);
  return opened;
}

/** `openDocumentsScreen` for a test that never refetches. */
export async function openDocuments(rows?: CertificateDocumentRow[]) {
  return (await openDocumentsScreen(rows)).user;
}

/** Opens a document's sheet from its row; the sheet, once it has loaded. */
export async function openSheet(overrides: Partial<CertificateDocument> = {}) {
  const document = certificateDocument(overrides);
  fetchDocument.mockResolvedValue(document);
  const user = await openDocuments([document]);
  await user.click(screen.getByRole("button", { name: "Open Good character for Ayesha Khan" }));
  const sheet = within(await screen.findByRole("dialog"));
  await sheet.findByText("Category");
  return { user, sheet };
}

/** Opens a dialog from the row's menu. */
export async function chooseRowAction(user: ReturnType<typeof userEvent.setup>, action: string) {
  await user.click(
    screen.getByRole("button", { name: "Actions for Good character for Ayesha Khan" }),
  );
  await user.click(await screen.findByRole("menuitem", { name: action }));
}
