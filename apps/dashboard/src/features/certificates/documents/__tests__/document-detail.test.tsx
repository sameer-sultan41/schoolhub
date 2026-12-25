import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";

import {
  asUser,
  openScreen,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  approvalStep,
  certificateDocument,
  DOCUMENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { stubObjectUrls } from "@/test-utils";

import { DocumentsScreen } from "../documents-screen";
import {
  DOCUMENT_VIEWER,
  fetchDocument,
  fetchTemplate,
  openDocuments,
  openSheet,
  previewDocument,
  stubDocuments,
} from "./documents-test-support";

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
  stubDocuments();
});

/** What the server writes on the steps left when a document is rejected. */
const CLOSED = {
  decision: "skipped",
  decided_at: "2026-12-12T08:00:00Z",
  note: "Closed: the document was rejected.",
  is_closed: true,
} as const;

describe("a document's sheet", () => {
  it("shows what the document prints, under the template's labels", async () => {
    const { sheet } = await openSheet();

    expect(await sheet.findByText("Father's name")).toBeInTheDocument();
    expect(sheet.getByText("Imran Khan")).toBeInTheDocument();
    expect(sheet.getByText("Prepared by the office")).toBeInTheDocument();
  });

  it("names the fields from their keys for someone who can't read the template", async () => {
    asUser(["certificates.document.view"]);
    const { sheet } = await openSheet();

    expect(sheet.getByText("Father name")).toBeInTheDocument();
    expect(fetchTemplate).not.toHaveBeenCalled();
  });

  it("names the blank required fields of a portal request", async () => {
    const { sheet } = await openSheet({
      requested_in_portal: true,
      missing_fields: ["manual.conduct", "student.father_name"],
    });

    expect(
      await sheet.findByText(/Required fields are blank: Conduct, Father's name\./),
    ).toBeInTheDocument();
  });

  it("shows how far the approval has come and whom it waits for", async () => {
    const { sheet } = await openSheet({
      status: "pending_approval",
      approvals: [
        approvalStep({
          decision: "approved",
          approver_name: "Omar Farooq",
          decided_at: "2026-12-12T08:00:00Z",
          note: "Checked",
        }),
        approvalStep({ id: "a1a2b3c4-0000-4000-8000-000000000002", level: 2 }),
      ],
    });

    expect(sheet.getByText("Omar Farooq")).toBeInTheDocument();
    expect(sheet.getByText("Checked")).toBeInTheDocument();
    expect(sheet.getAllByText("Role holder: Sana Malik")).toHaveLength(2);
    expect(sheet.getByText("Waiting for a decision")).toBeInTheDocument();
  });

  it("still shows a step nobody could decide as skipped, with its note", async () => {
    const note = "Skipped: no one could decide this step.";
    const { sheet } = await openSheet({
      status: "cancelled",
      cancel_reason: "Asked for twice",
      approvals: [
        approvalStep({ decision: "skipped", decided_at: "2026-12-12T08:00:00Z", note }),
        approvalStep({ id: "a1a2b3c4-0000-4000-8000-000000000002", level: 2, ...CLOSED }),
      ],
    });

    expect(sheet.getByText("Skipped")).toBeInTheDocument();
    expect(sheet.getByText(note)).toBeInTheDocument();
    expect(sheet.getByText("Not reached")).toBeInTheDocument();
  });

  it("shows why it was rejected, and the step nobody reached", async () => {
    const { sheet } = await openSheet({
      status: "rejected",
      rejection_reason: "Wrong date of birth",
      approvals: [
        approvalStep({ decision: "rejected", decided_at: "2026-12-12T08:00:00Z" }),
        approvalStep({
          id: "a1a2b3c4-0000-4000-8000-000000000002",
          level: 2,
          step_kind: "any",
          assignee_name: null,
          ...CLOSED,
        }),
      ],
    });

    expect(sheet.getByText("Rejected: Wrong date of birth")).toBeInTheDocument();
    expect(sheet.getByText("Not reached")).toBeInTheDocument();
    expect(sheet.queryByText("Skipped")).not.toBeInTheDocument();
    expect(sheet.queryByText(CLOSED.note)).not.toBeInTheDocument();
    expect(sheet.getByText("Any approver")).toBeInTheDocument();
  });

  it.each([
    ["Asked for twice", "Cancelled: Asked for twice"],
    ["", "Cancelled. No reason was given."],
  ])("shows why it was cancelled (%j)", async (reason, shown) => {
    const { sheet } = await openSheet({ status: "cancelled", cancel_reason: reason });

    expect(sheet.getByText(shown)).toBeInTheDocument();
  });

  it("says a document without steps needed no approval", async () => {
    const { sheet } = await openSheet({
      status: "approved",
      approved_at: "2026-12-12T08:00:00Z",
    });

    expect(sheet.getByText(/this template needs no approval/)).toBeInTheDocument();
    expect(sheet.getByText("Approved on")).toBeInTheDocument();
  });

  it("offers a viewer only the preview", async () => {
    asUser(DOCUMENT_VIEWER);
    const { sheet } = await openSheet();

    expect(sheet.getByRole("button", { name: "Preview" })).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Edit" })).not.toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Submit for approval" })).not.toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Cancel document" })).not.toBeInTheDocument();
  });

  it("opens the document's own PDF", async () => {
    const restoreObjectUrls = stubObjectUrls("blob:document");
    const tab = { opener: window, close: jest.fn(), location: { replace: jest.fn() } };
    const open = jest.spyOn(window, "open").mockReturnValue(tab as unknown as Window);
    try {
      previewDocument.mockResolvedValue(new Blob(["%PDF"]));
      const { user, sheet } = await openSheet();

      await user.click(sheet.getByRole("button", { name: "Preview" }));

      await waitFor(() => {
        expect(tab.location.replace).toHaveBeenCalledWith("blob:document");
      });
      expect(previewDocument).toHaveBeenCalledWith(DOCUMENT_ID);
    } finally {
      open.mockRestore();
      restoreObjectUrls();
    }
  });

  it("says it couldn't be loaded, and loads it when asked again", async () => {
    fetchDocument
      .mockRejectedValueOnce(
        new ApiError({
          code: "unknown_code",
          message: "The server is restarting.",
          status: 503,
          url: "/generated-documents/1",
        }),
      )
      .mockResolvedValue(certificateDocument());
    const user = await openDocuments();
    await user.click(screen.getByRole("button", { name: "Open Good character for Ayesha Khan" }));

    expect(await screen.findByText("The server is restarting.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Imran Khan")).toBeInTheDocument();
  });

  it("puts the document away once the server no longer has it for the viewer", async () => {
    fetchDocument.mockResolvedValue(certificateDocument());
    const { user, refetchAll } = await openScreen(<DocumentsScreen />);
    await user.click(
      await screen.findByRole("button", { name: "Open Good character for Ayesha Khan" }),
    );
    expect(await screen.findByText("Imran Khan")).toBeInTheDocument();

    fetchDocument.mockRejectedValue(
      new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/x" }),
    );
    await refetchAll();

    const sheet = within(screen.getByRole("dialog"));
    expect(
      await sheet.findByText("This document is gone, or you can no longer see it."),
    ).toBeInTheDocument();
    expect(sheet.queryByText("Imran Khan")).not.toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Preview" })).not.toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Try again" })).not.toBeInTheDocument();
  });

  it("closes", async () => {
    const { user, sheet } = await openSheet();

    await user.click(sheet.getByRole("button", { name: "Close" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
