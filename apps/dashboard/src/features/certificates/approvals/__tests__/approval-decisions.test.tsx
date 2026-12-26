import { ApiError } from "@schoolhub/api-client";
import { act, screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  expectHeldOpen,
  refusal,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import type { CertificateDocument } from "@/services";
import {
  approvalStep,
  bulkOutcome,
  certificateApprovalRow,
  certificateDocument,
  DOCUMENT_ID,
  OTHER_DOCUMENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { deferred } from "@/services/modules/promotions/__tests__/promotions-fixtures";

import {
  approveDocument,
  bulkApproveDocuments,
  fetchWaitingDocument,
  fetchWaitingDocumentPage,
  FIRST,
  FIRST_ROW,
  openApprovals,
  openWaitingSheet,
  rejectDocument,
  SECOND,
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

const GONE = "This document no longer waits for your decision. It may already have been decided.";
const MOVED_ON = "This document changed since you opened it. Load it again.";
const movedOn = () => new ApiError({ code: "conflict", message: MOVED_ON, status: 409, url: "/x" });
const notFound = () =>
  new ApiError({ code: "not_found", message: "Not found.", status: 404, url: "/x" });

beforeEach(() => {
  stubApprovals();
});

describe("approving one document", () => {
  async function openApprove() {
    const user = await openApprovals();
    await user.click(screen.getByRole("button", { name: `Approve ${FIRST}` }));
    const dialog = within(await screen.findByRole("dialog", { name: "Approve this document?" }));
    return { user, dialog };
  }

  it.each([
    ["pending_approval", "Step approved. The document now waits for the next one."],
    ["approved", "Document approved."],
    ["issued", "Document approved and issued."],
  ] as const)("says what became of it: %s", async (status, message) => {
    approveDocument.mockResolvedValue(certificateDocument({ status }));
    const { user, dialog } = await openApprove();

    await user.type(dialog.getByLabelText("Note (optional)"), "Checked");
    await user.click(dialog.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(message);
    });
    expect(approveDocument).toHaveBeenCalledWith(DOCUMENT_ID, 1, "Checked");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("shows the server's reason and reloads the queue when somebody was first", async () => {
    approveDocument.mockRejectedValue(
      refusal("status", "One person cannot decide two steps of a document."),
    );
    const { user, dialog } = await openApprove();
    const reads = fetchWaitingDocumentPage.mock.calls.length;

    await user.click(dialog.getByRole("button", { name: "Approve" }));

    expect(
      await dialog.findByText("One person cannot decide two steps of a document."),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchWaitingDocumentPage.mock.calls.length).toBeGreaterThan(reads);
    });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says when the document moved to another step, and holds the button", async () => {
    approveDocument.mockRejectedValue(movedOn());
    const { user, dialog } = await openApprove();
    const reads = fetchWaitingDocumentPage.mock.calls.length;

    await user.click(dialog.getByRole("button", { name: "Approve" }));

    expect(await dialog.findByText(MOVED_ON)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Approve" })).toBeDisabled();
    await waitFor(() => {
      expect(fetchWaitingDocumentPage.mock.calls.length).toBeGreaterThan(reads);
    });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("does nothing when backed out of", async () => {
    const { user, dialog } = await openApprove();

    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(approveDocument).not.toHaveBeenCalled();
  });
});

describe("rejecting one document", () => {
  async function openReject(overrides: Parameters<typeof certificateApprovalRow>[0] = {}) {
    const user = await openApprovals([certificateApprovalRow(overrides)]);
    await user.click(screen.getByRole("button", { name: `Reject ${FIRST}` }));
    const dialog = within(await screen.findByRole("dialog", { name: "Reject this document?" }));
    return { user, dialog };
  }

  it("needs a reason, and sends it", async () => {
    rejectDocument.mockResolvedValue(certificateDocument({ status: "rejected" }));
    const { user, dialog } = await openReject();

    await user.click(dialog.getByRole("button", { name: "Reject" }));
    expect(await dialog.findByText("Say why you are rejecting it.")).toBeInTheDocument();
    expect(rejectDocument).not.toHaveBeenCalled();

    await user.type(dialog.getByLabelText("Reason"), "Wrong date of birth");
    await user.click(dialog.getByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Document rejected.");
    });
    expect(rejectDocument).toHaveBeenCalledWith(DOCUMENT_ID, 1, "Wrong date of birth");
  });

  it("puts the server's refusal of the reason on its field", async () => {
    rejectDocument.mockRejectedValue(refusal("reason", "Say why this document is being rejected."));
    const { user, dialog } = await openReject();

    await user.type(dialog.getByLabelText("Reason"), "x");
    await user.click(dialog.getByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(dialog.getByLabelText("Reason")).toHaveAccessibleDescription(
        /Say why this document is being rejected\./,
      );
    });
  });

  it.each([
    [true, "The family that asked for it will see your reason."],
    [false, "Shown to anyone who can open the document."],
  ])("says who reads the reason (portal request: %s)", async (requestedInPortal, hint) => {
    const { dialog } = await openReject({ requested_in_portal: requestedInPortal });

    expect(dialog.getByText(hint)).toBeInTheDocument();
  });
});

describe("while the server is deciding", () => {
  it.each([
    ["Approve", "Approve this document?", approveDocument, "approved", "Document approved."],
    ["Reject", "Reject this document?", rejectDocument, "rejected", "Document rejected."],
  ] as const)(
    "%s can't be closed, and says what happened on the answer",
    async (action, title, request, status, message) => {
      const answer = deferred<CertificateDocument>();
      request.mockReturnValue(answer.promise);
      const user = await openApprovals();
      await user.click(screen.getByRole("button", { name: `${action} ${FIRST}` }));
      const dialog = within(await screen.findByRole("dialog", { name: title }));
      await user.type(dialog.getByRole("textbox"), "Checked");
      await user.click(dialog.getByRole("button", { name: action }));

      await expectHeldOpen(user);
      expect(toast.success).not.toHaveBeenCalled();

      await act(async () => {
        answer.resolve(certificateDocument({ status }));
        await answer.promise;
      });
      await waitFor(() => {
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      });
      expect(toast.success).toHaveBeenCalledWith(message);
    },
  );
});

describe("deciding from the sheet", () => {
  it("closes the sheet once decided", async () => {
    approveDocument.mockResolvedValue(certificateDocument({ status: "approved" }));
    fetchWaitingDocument.mockResolvedValue(
      certificateDocument({
        status: "pending_approval",
        approvals: [
          approvalStep({ decision: "approved" }),
          approvalStep({ id: "a1a2b3c4-0000-4000-8000-000000000002", level: 2 }),
        ],
      }),
    );
    const { user, sheet } = await openWaitingSheet();

    await user.click(sheet.getByRole("button", { name: "Approve" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Approve this document?" }));
    await user.click(dialog.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    // The step the sheet showed, though the row behind it was read at step 1.
    expect(approveDocument).toHaveBeenCalledWith(DOCUMENT_ID, 2, "");
    expect(screen.queryByText("Imran Khan")).not.toBeInTheDocument();
  });

  it("says when somebody else decided it, and takes its values and buttons away", async () => {
    rejectDocument.mockRejectedValue(notFound());
    const { user, sheet } = await openWaitingSheet();
    fetchWaitingDocument.mockRejectedValue(notFound());

    await user.click(sheet.getByRole("button", { name: "Reject" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Reject this document?" }));
    await user.type(dialog.getByLabelText("Reason"), "Wrong date of birth");
    await user.click(dialog.getByRole("button", { name: "Reject" }));
    expect(await dialog.findByText(GONE)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    const left = within(await screen.findByRole("dialog", { name: "Document" }));
    expect(await left.findByText(GONE)).toBeInTheDocument();
    expect(left.queryByText("Imran Khan")).not.toBeInTheDocument();
    expect(left.queryByRole("button", { name: "Approve" })).not.toBeInTheDocument();
  });
});

describe("approving the ticked documents", () => {
  async function openBulkApprove() {
    const user = await openApprovals([FIRST_ROW, SECOND_ROW]);
    await user.click(screen.getByRole("checkbox", { name: `Select ${FIRST}` }));
    await user.click(screen.getByRole("checkbox", { name: `Select ${SECOND}` }));
    expect(screen.getByText("2 selected, at most 100 at a time")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Approve selected" }));
    const dialog = within(await screen.findByRole("dialog", { name: "Approve 2 documents?" }));
    return { user, dialog };
  }

  it.each([
    ["approved", "approved", "2 documents approved."],
    [
      "pending_approval",
      "pending_approval",
      "2 steps approved. Their documents now wait for the next step.",
    ],
    ["issued", "pending_approval", "1 approved, and 1 now waiting for the next step."],
  ] as const)("says what became of them: %s and %s", async (first, second, message) => {
    bulkApproveDocuments.mockResolvedValue([
      bulkOutcome({ outcome: first }),
      bulkOutcome({ id: OTHER_DOCUMENT_ID, outcome: second }),
    ]);
    const { user, dialog } = await openBulkApprove();

    await user.type(dialog.getByLabelText("Note (optional)"), "Checked");
    await user.click(dialog.getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(message);
    });
    // Each at the step its own row showed.
    expect(bulkApproveDocuments).toHaveBeenCalledWith(
      [
        { id: DOCUMENT_ID, level: 1 },
        { id: OTHER_DOCUMENT_ID, level: 2 },
      ],
      "Checked",
    );
  });

  it("names each one left out with the reason, and keeps it ticked", async () => {
    bulkApproveDocuments.mockResolvedValue([
      bulkOutcome({ outcome: "approved" }),
      bulkOutcome({
        id: OTHER_DOCUMENT_ID,
        outcome: "refused",
        code: "domain_rule_violation",
        message: "One person cannot decide two steps of a document.",
      }),
    ]);
    const { user, dialog } = await openBulkApprove();

    await user.click(dialog.getByRole("button", { name: "Approve" }));

    expect(await dialog.findByText("1 document approved.")).toBeInTheDocument();
    const item = within(dialog.getByRole("listitem"));
    expect(item.getByText(SECOND)).toBeInTheDocument();
    expect(item.getByText("One person cannot decide two steps of a document.")).toBeInTheDocument();
    const [close] = dialog.getAllByRole("button", { name: "Close" });
    if (close) await user.click(close);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("checkbox", { name: `Select ${FIRST}` })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: `Select ${SECOND}` })).toBeChecked();
  });

  it("explains one somebody else decided, which the server gives no message for", async () => {
    bulkApproveDocuments.mockResolvedValue([
      bulkOutcome({ outcome: "approved" }),
      bulkOutcome({ id: OTHER_DOCUMENT_ID, outcome: "not_found" }),
    ]);
    const { user, dialog } = await openBulkApprove();

    await user.click(dialog.getByRole("button", { name: "Approve" }));

    expect(await dialog.findByText(GONE)).toBeInTheDocument();
  });
});
