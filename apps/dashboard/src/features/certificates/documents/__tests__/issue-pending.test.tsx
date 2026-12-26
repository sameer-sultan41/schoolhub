import type { PermissionKey } from "@schoolhub/types";
import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";

import {
  bulkIssueDocuments,
  fetchSchoolSettings,
  ISSUER,
  issueDocument,
  stubRegistry,
} from "@/features/certificates/registry/__tests__/registry-test-support";
import {
  asUser,
  button,
  expectHeldOpen,
  fetchTemplate,
  renderScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import type { CertificateBulkOutcome, CertificateTemplate, CertificateWithJob } from "@/services";
import {
  bulkOutcome,
  certificateDocumentRow,
  DOCUMENT_ID,
  JOB_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import {
  newCertificate,
  SERIAL,
} from "@/services/modules/certificate-registry/__tests__/certificate-registry-fixtures";
import { certificateTemplate } from "@/services/modules/certificates/__tests__/certificates-fixtures";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";

import { BulkIssueDialog } from "../bulk-issue-dialog";
import { DocumentActionDialog } from "../document-action-dialog";
import { openDocuments, stubDocuments } from "./documents-test-support";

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
const onClose = jest.fn();

beforeEach(() => {
  stubRegistry();
  stubDocuments();
  asUser(OFFICE);
});

const openIssue = () =>
  renderScreen(<DocumentActionDialog action="issue" document={APPROVED} onClose={onClose} />);

async function issueIsEnabled() {
  await waitFor(() => {
    expect(button("Issue")).toBeEnabled();
  });
}

describe("before it is known whether a date may be set", () => {
  it("waits for the template, then offers the date", async () => {
    const template = deferred<CertificateTemplate>();
    fetchTemplate.mockReturnValue(template.promise);
    await openIssue();
    await waitFor(() => {
      expect(fetchTemplate).toHaveBeenCalled();
    });

    expect(button("Issue")).toBeDisabled();
    expect(screen.getByText("Loading")).toBeInTheDocument();
    expect(screen.queryByLabelText(EXPIRY)).not.toBeInTheDocument();

    await act(async () => {
      template.resolve(certificateTemplate({ one_per_session: false }));
      await template.promise;
    });
    expect(await screen.findByLabelText(EXPIRY)).toBeInTheDocument();
    await issueIsEnabled();
  });

  it("waits for the school's time zone", async () => {
    fetchSchoolSettings.mockReturnValue(new Promise(() => undefined));
    await openIssue();
    await waitFor(() => {
      expect(fetchSchoolSettings).toHaveBeenCalled();
    });

    expect(button("Issue")).toBeDisabled();
    expect(screen.getByText("Loading")).toBeInTheDocument();
  });

  it("can still issue when the template can't be read", async () => {
    fetchTemplate.mockRejectedValue(new Error("offline"));
    await openIssue();

    await issueIsEnabled();
    expect(screen.getByLabelText(EXPIRY)).toBeInTheDocument();
  });

  it("can still issue when the time zone can't be read", async () => {
    fetchSchoolSettings.mockRejectedValue(new Error("offline"));
    await openIssue();

    await issueIsEnabled();
    expect(screen.getByLabelText(EXPIRY)).toBeDisabled();
  });
});

describe("while a request waits for its answer", () => {
  it("issues once on a double click", async () => {
    issueDocument.mockReturnValue(new Promise(() => undefined));
    await openIssue();
    await issueIsEnabled();

    // Both clicks land before the first one's validation ends and disables the button.
    fireEvent.click(button("Issue"));
    fireEvent.click(button("Issue"));

    await waitFor(() => {
      expect(button("Cancel")).toBeDisabled();
    });
    expect(issueDocument).toHaveBeenCalledTimes(1);
  });

  it("keeps the issue dialog open, then shows the certificate", async () => {
    const answer = deferred<CertificateWithJob>();
    issueDocument.mockReturnValue(answer.promise);
    const user = await openIssue();
    await issueIsEnabled();
    await user.click(button("Issue"));

    await expectHeldOpen(user);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      answer.resolve({ certificate: newCertificate(), jobId: JOB_ID });
      await answer.promise;
    });
    expect(await screen.findByText(SERIAL)).toBeInTheDocument();
  });

  it("keeps the bulk dialog open, then closes it on the answer", async () => {
    const answer = deferred<{ results: CertificateBulkOutcome[]; jobId: string | null }>();
    bulkIssueDocuments.mockReturnValue(answer.promise);
    const user = await renderScreen(
      <BulkIssueDialog documents={[APPROVED]} onSettled={jest.fn()} onClose={onClose} />,
    );
    await user.click(button("Issue"));

    await expectHeldOpen(user);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => {
      answer.resolve({
        results: [bulkOutcome({ id: DOCUMENT_ID, outcome: "issued" })],
        jobId: JOB_ID,
      });
      await answer.promise;
    });
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(toast.success).toHaveBeenCalledTimes(1);
  });
});

it("sends a new key once the bulk dialog is opened again", async () => {
  bulkIssueDocuments.mockRejectedValue(new Error("offline"));
  const user = await openDocuments([APPROVED]);
  await user.click(screen.getByRole("checkbox", { name: "Select Good character for Ayesha Khan" }));
  const issueSelected = async () => {
    await user.click(await screen.findByRole("button", { name: "Issue selected" }));
    await user.click(await screen.findByRole("button", { name: "Issue" }));
    await screen.findByText("Something went wrong. Please try again.");
    await user.click(button("Cancel"));
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  };
  await issueSelected();
  await issueSelected();

  const [first, second] = bulkIssueDocuments.mock.calls.map((call) => call[1]);
  expect(first).toBeTruthy();
  expect(second).toBeTruthy();
  expect(second).not.toBe(first);
});
