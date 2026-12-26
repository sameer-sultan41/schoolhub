import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor } from "@testing-library/react";

import { renderScreen } from "@/features/certificates/templates/__tests__/certificates-test-support";
import { Services } from "@/services";
import {
  certificateApprovalRow,
  DOCUMENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { lastArg, numberedPage, pick, rowOf, urlParam } from "@/test-fixtures/list-screen";
import { stubObjectUrls } from "@/test-utils";

import { ApprovalsScreen } from "../approvals-screen";
import {
  APPROVALS_URL,
  fetchWaitingDocumentPage,
  FIRST,
  FIRST_ROW,
  openApprovals,
  openWaitingSheet,
  previewWaitingDocument,
  SECOND_ROW,
  stubApprovals,
} from "./approvals-test-support";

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

beforeEach(() => {
  stubApprovals();
});

describe("the approval queue", () => {
  it("shows each document, whom it is about and which step waits", async () => {
    await openApprovals([FIRST_ROW, SECOND_ROW]);

    expect(rowOf("Ayesha Khan").getByText("1 of 2")).toBeInTheDocument();
    expect(rowOf("Zain Ali").getByText("2 of 2")).toBeInTheDocument();
    expect(rowOf("Zain Ali").getByText("Good character")).toBeInTheDocument();
  });

  it("shows no step number when the server sends none", async () => {
    await openApprovals([certificateApprovalRow({ current_level: null })]);

    expect(rowOf("Ayesha Khan").queryByText(/of 2/)).not.toBeInTheDocument();
  });

  it("asks for the longest waiting first", async () => {
    await openApprovals();

    expect(lastArg(fetchWaitingDocumentPage)).toEqual(
      expect.objectContaining({ ordering: "created_at" }),
    );
  });

  it("filters by category, person and source, each kept in the URL", async () => {
    const user = await openApprovals();

    await pick(user, "Category", "Transfer certificate");
    await pick(user, "About", "Staff");
    await pick(user, "Source", "Requested from portal");

    await waitFor(() => {
      expect(lastArg(fetchWaitingDocumentPage)).toEqual(
        expect.objectContaining({
          category: "transfer_certificate",
          subjectType: "staff",
          requestedInPortal: true,
        }),
      );
    });
    expect(["category", "subject", "source"].map(urlParam)).toEqual([
      "transfer_certificate",
      "staff",
      "portal",
    ]);
  });

  it("says nothing is waiting", async () => {
    fetchWaitingDocumentPage.mockResolvedValue(numberedPage([]));
    await renderScreen(<ApprovalsScreen />);

    expect(await screen.findByText("Nothing is waiting for you")).toBeInTheDocument();
  });

  it("says nothing matches when a filter is on", async () => {
    stubApprovals(`${APPROVALS_URL}?category=bonafide`);
    fetchWaitingDocumentPage.mockResolvedValue(numberedPage([]));
    await renderScreen(<ApprovalsScreen />);

    expect(await screen.findByText("Nothing matches these filters")).toBeInTheDocument();
    expect(screen.queryByText("Nothing is waiting for you")).not.toBeInTheDocument();
  });

  it("says it couldn't be loaded, and loads it when asked again", async () => {
    fetchWaitingDocumentPage
      .mockRejectedValueOnce(
        new ApiError({
          code: "unknown_code",
          message: "The server is restarting.",
          status: 503,
          url: "/certificate-approvals",
        }),
      )
      .mockResolvedValue(numberedPage([FIRST_ROW]));
    const user = await renderScreen(<ApprovalsScreen />);

    expect(await screen.findByText("The server is restarting.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Ayesha Khan")).toBeInTheDocument();
  });
});

describe("a waiting document's sheet", () => {
  it("reads and previews through the queue alone, with the approve key alone", async () => {
    const restoreObjectUrls = stubObjectUrls("blob:document");
    const tab = { opener: window, close: jest.fn(), location: { replace: jest.fn() } };
    const open = jest.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    try {
      previewWaitingDocument.mockResolvedValue(new Blob(["%PDF"]));
      const { user, sheet } = await openWaitingSheet();
      expect(sheet.getByText("Father name")).toBeInTheDocument();
      expect(sheet.getByText("Waiting for a decision")).toBeInTheDocument();

      await user.click(sheet.getByRole("button", { name: "Preview" }));

      await waitFor(() => {
        expect(tab.location.replace).toHaveBeenCalledWith("blob:document");
      });
      expect(previewWaitingDocument).toHaveBeenCalledWith(DOCUMENT_ID);
      for (const read of [
        Services.certificateDocuments.fetchDocument,
        Services.certificateDocuments.fetchDocumentPage,
        Services.certificateDocuments.previewDocument,
        Services.certificates.fetchTemplate,
        Services.certificates.fetchActiveTemplates,
        Services.students.fetchStudentById,
        Services.staff.fetchStaffById,
      ]) {
        expect(read).not.toHaveBeenCalled();
      }
    } finally {
      open.mockRestore();
      restoreObjectUrls();
    }
  });

  it("closes", async () => {
    const { user, sheet } = await openWaitingSheet();

    await user.click(sheet.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("button", { name: `Open ${FIRST}` })).toBeInTheDocument();
  });
});
