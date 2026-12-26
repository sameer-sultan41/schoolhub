import type { PermissionKey } from "@schoolhub/types";
import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  bulkIssueDocuments,
  fetchCertificate,
  fetchSchoolSettings,
  ISSUER,
  issueDocument,
  stubRegistry,
} from "@/features/certificates/registry/__tests__/registry-test-support";
import {
  asUser,
  button,
  fetchTemplate,
  openScreen,
  refusal,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import type { CertificateDocumentRow } from "@/services";
import {
  bulkOutcome,
  certificateDocumentRow,
  DOCUMENT_ID,
  JOB_ID,
  OTHER_DOCUMENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import {
  newCertificate,
  SERIAL,
  VERIFICATION_URL,
} from "@/services/modules/certificate-registry/__tests__/certificate-registry-fixtures";
import { CERTIFICATE_RENDER_JOBS_KEY } from "@/services/modules/certificate-registry/certificate-registry-constant";
import { certificateTemplate } from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { numberedPage } from "@/test-fixtures/list-screen";

import { BulkIssueDialog } from "../bulk-issue-dialog";
import { DocumentActionDialog } from "../document-action-dialog";
import { DocumentsTable } from "../documents-table";
import { DOCUMENTS_URL, fetchDocumentPage } from "./documents-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => object }>("@/test-utils");
  return testUtils.createNavigationMock();
});
jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));
jest.mock("@/services", () =>
  jest
    .requireActual<{ certificatesServicesMock: () => unknown }>(
      "../../templates/__tests__/certificates-services-mock",
    )
    .certificatesServicesMock(),
);

const OFFICE: PermissionKey[] = [
  ...ISSUER,
  "certificates.document.generate",
  "certificates.template.view",
];
const APPROVED = certificateDocumentRow({ status: "approved" });
const EXPIRY = "Valid until (optional)";

beforeEach(() => {
  stubRegistry(DOCUMENTS_URL);
  asUser(OFFICE);
});

describe("issuing one document", () => {
  const onClose = jest.fn();
  async function openIssue(overrides: Partial<CertificateDocumentRow> = {}) {
    const user = await renderScreen(
      <DocumentActionDialog
        action="issue"
        document={{ ...APPROVED, ...overrides }}
        onClose={onClose}
      />,
    );
    await waitFor(() => {
      expect(button("Issue")).toBeEnabled();
    });
    return user;
  }
  async function typeExpiry(user: Awaited<ReturnType<typeof openIssue>>, day: string) {
    const field = await screen.findByLabelText(EXPIRY);
    await waitFor(() => {
      expect(field).toBeEnabled();
    });
    await user.type(field, day);
  }

  it("sends no expiry by default, then shows the certificate while its PDF is made", async () => {
    const certificate = newCertificate();
    issueDocument.mockResolvedValue({ certificate, jobId: JOB_ID });
    fetchCertificate.mockResolvedValue(certificate);
    const user = await openIssue();

    await user.click(button("Issue"));

    const result = within(await screen.findByRole("dialog", { name: "Certificate issued" }));
    expect(result.getByText(SERIAL)).toBeInTheDocument();
    expect(result.getByText(VERIFICATION_URL)).toBeInTheDocument();
    expect(await result.findByRole("button", { name: `Download ${SERIAL}` })).toBeInTheDocument();
    expect(issueDocument).toHaveBeenCalledWith(DOCUMENT_ID, {}, expect.any(String));
  });

  it("sends the end of the last day at the school", async () => {
    issueDocument.mockResolvedValue({ certificate: newCertificate(), jobId: JOB_ID });
    const user = await openIssue();
    await typeExpiry(user, "2099-01-31");

    await user.click(button("Issue"));

    await waitFor(() => {
      expect(issueDocument).toHaveBeenCalledWith(
        DOCUMENT_ID,
        { expires_at: "2099-01-31T18:59:59.000Z" },
        expect.any(String),
      );
    });
  });

  it("shows a refused date on the field", async () => {
    issueDocument.mockRejectedValue(refusal("expires_at", "The expiry must be in the future."));
    const user = await openIssue();
    await typeExpiry(user, "2020-01-31");

    await user.click(button("Issue"));

    expect(await screen.findByText("The expiry must be in the future.")).toBeInTheDocument();
    expect(screen.getByLabelText(EXPIRY)).toBeInvalid();
  });

  it("offers no date when the template is given once per session", async () => {
    fetchTemplate.mockResolvedValue(certificateTemplate({ one_per_session: true }));
    const { refetchAll } = await openScreen(
      <DocumentActionDialog action="issue" document={APPROVED} onClose={onClose} />,
    );
    await refetchAll();

    expect(fetchTemplate).toHaveBeenCalled();
    expect(screen.queryByLabelText(EXPIRY)).not.toBeInTheDocument();
  });

  it("offers no date on a transfer certificate, and shows a refusal of one at the top", async () => {
    issueDocument.mockRejectedValue(
      refusal("expires_at", "A certificate given once per session cannot expire."),
    );
    const user = await openIssue({ category: "transfer_certificate" });
    expect(screen.queryByLabelText(EXPIRY)).not.toBeInTheDocument();

    await user.click(button("Issue"));

    expect(
      await screen.findByText("A certificate given once per session cannot expire."),
    ).toBeInTheDocument();
  });

  it("explains why no date can be set when the school's time zone can't be read", async () => {
    fetchSchoolSettings.mockRejectedValue(new Error("offline"));
    await openIssue();

    expect(await screen.findByText(/time zone couldn't be read/)).toBeInTheDocument();
    expect(screen.getByLabelText(EXPIRY)).toBeDisabled();
  });

  it("shows a refusal about the document at the top", async () => {
    issueDocument.mockRejectedValue(refusal("status", "Only an approved document can be issued."));
    const user = await openIssue();

    await user.click(button("Issue"));

    expect(await screen.findByText("Only an approved document can be issued.")).toBeInTheDocument();
  });

  it("reads the list again after a refusal, so the row shows what the document is now", async () => {
    fetchDocumentPage
      .mockResolvedValueOnce(numberedPage([APPROVED]))
      .mockResolvedValue(numberedPage([{ ...APPROVED, status: "issued" }]));
    issueDocument.mockRejectedValue(refusal("status", "Only an approved document can be issued."));
    const user = await renderScreen(
      <>
        <DocumentsTable onOpen={jest.fn()} onAction={jest.fn()} onBulkAction={jest.fn()} />
        <DocumentActionDialog action="issue" document={APPROVED} onClose={onClose} />
      </>,
    );
    // Behind the open dialog, so hidden from assistive technology.
    const table = () => within(screen.getByRole("table", { hidden: true }));
    await waitFor(() => {
      expect(table().getByText("Approved")).toBeInTheDocument();
      expect(button("Issue")).toBeEnabled();
    });

    await user.click(button("Issue"));

    await waitFor(() => {
      expect(table().getByText("Issued")).toBeInTheDocument();
    });
    expect(table().queryByText("Approved")).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("sends the same key when an unanswered request is tried again", async () => {
    issueDocument
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ certificate: newCertificate(), jobId: JOB_ID });
    const user = await openIssue();
    await user.click(button("Issue"));
    await screen.findByText("Something went wrong. Please try again.");

    await user.click(button("Issue"));

    await waitFor(() => {
      expect(issueDocument).toHaveBeenCalledTimes(2);
    });
    const [first, second] = issueDocument.mock.calls.map((call) => call[2]);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });
});

describe("ticking drafts and approved documents together", () => {
  const DRAFT = certificateDocumentRow({ id: OTHER_DOCUMENT_ID, subject_name: "Zain Ali" });
  const TICK_APPROVED = "Select Good character for Ayesha Khan";
  const TICK_DRAFT = "Select Good character for Zain Ali";

  async function tickBoth() {
    fetchDocumentPage.mockResolvedValue(numberedPage([APPROVED, DRAFT]));
    const onBulkAction = jest.fn();
    const user = await renderScreen(
      <DocumentsTable onOpen={jest.fn()} onAction={jest.fn()} onBulkAction={onBulkAction} />,
    );
    await user.click(await screen.findByRole("checkbox", { name: TICK_APPROVED }));
    await user.click(screen.getByRole("checkbox", { name: TICK_DRAFT }));
    return { user, onBulkAction };
  }

  it("gives each action its own rows", async () => {
    const { user, onBulkAction } = await tickBoth();

    await user.click(button("Issue selected"));
    await user.click(button("Submit selected"));

    expect(onBulkAction).toHaveBeenNthCalledWith(1, "issue", [APPROVED], expect.any(Function));
    expect(onBulkAction).toHaveBeenNthCalledWith(2, "submit", [DRAFT], expect.any(Function));
  });

  it("keeps the other action's rows ticked once one has ended", async () => {
    const { user, onBulkAction } = await tickBoth();
    onBulkAction.mockImplementation(
      (_action: string, _documents: unknown, selectRows: (ids: string[]) => void) => {
        selectRows([]);
      },
    );

    await user.click(button("Issue selected"));

    expect(screen.getByRole("checkbox", { name: TICK_APPROVED })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: TICK_DRAFT })).toBeChecked();
    expect(screen.queryByRole("button", { name: "Issue selected" })).not.toBeInTheDocument();
  });

  it("offers only what the viewer may do", async () => {
    asUser(ISSUER);
    fetchDocumentPage.mockResolvedValue(numberedPage([APPROVED, DRAFT]));
    await renderScreen(
      <DocumentsTable onOpen={jest.fn()} onAction={jest.fn()} onBulkAction={jest.fn()} />,
    );

    expect(await screen.findByRole("checkbox", { name: TICK_APPROVED })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: TICK_DRAFT })).not.toBeInTheDocument();
  });
});

describe("issuing the ticked documents", () => {
  const SECOND = { ...APPROVED, id: OTHER_DOCUMENT_ID, subject_name: "Zain Ali" };
  const onSettled = jest.fn();
  const onClose = jest.fn();
  const openBulkIssue = () =>
    renderScreen(
      <BulkIssueDialog documents={[APPROVED, SECOND]} onSettled={onSettled} onClose={onClose} />,
    );
  const issued = (id: string) => bulkOutcome({ id, outcome: "issued" });

  it("names each document before anything is issued", async () => {
    await openBulkIssue();

    const list = within(screen.getByRole("list", { name: "Documents to issue" }));
    expect(list.getAllByRole("listitem").map((item) => item.textContent)).toEqual([
      "Good character for Ayesha Khan",
      "Good character for Zain Ali",
    ]);
    expect(bulkIssueDocuments).not.toHaveBeenCalled();
  });

  it("issues them all and remembers the job that makes their PDFs", async () => {
    bulkIssueDocuments.mockResolvedValue({
      results: [issued(DOCUMENT_ID), issued(OTHER_DOCUMENT_ID)],
      jobId: JOB_ID,
    });
    const user = await openBulkIssue();

    await user.click(button("Issue"));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(
        "2 certificates issued. Their PDFs will be in the registry.",
      );
    });
    expect(onClose).toHaveBeenCalled();
    expect(JSON.parse(window.sessionStorage.getItem(CERTIFICATE_RENDER_JOBS_KEY) ?? "")).toEqual({
      [DOCUMENT_ID]: JOB_ID,
      [OTHER_DOCUMENT_ID]: JOB_ID,
    });
  });

  it("names each one left out with the reason, and hands it back to stay ticked", async () => {
    bulkIssueDocuments.mockResolvedValue({
      results: [
        issued(DOCUMENT_ID),
        bulkOutcome({
          id: OTHER_DOCUMENT_ID,
          outcome: "refused",
          code: "validation_error",
          message: "Already issued this session.",
        }),
      ],
      jobId: JOB_ID,
    });
    const user = await openBulkIssue();

    await user.click(button("Issue"));

    const item = within(await screen.findByRole("listitem"));
    expect(item.getByText("Good character for Zain Ali")).toBeInTheDocument();
    expect(item.getByText("Already issued this session.")).toBeInTheDocument();
    expect(onSettled).toHaveBeenCalledWith([OTHER_DOCUMENT_ID]);
  });

  it("sends the same key when an unanswered request is tried again", async () => {
    bulkIssueDocuments
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValue({ results: [issued(DOCUMENT_ID)], jobId: null });
    const user = await openBulkIssue();
    await user.click(button("Issue"));
    await screen.findByText("Something went wrong. Please try again.");

    await user.click(button("Issue"));

    await waitFor(() => {
      expect(bulkIssueDocuments).toHaveBeenCalledTimes(2);
    });
    const [first, second] = bulkIssueDocuments.mock.calls.map((call) => call[1]);
    expect(first).toBeTruthy();
    expect(second).toBe(first);
  });
});
