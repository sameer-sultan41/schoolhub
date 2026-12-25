import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  asUser,
  refusal,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  approvalStep,
  certificateDocument,
  certificateDocumentRow,
  DOCUMENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";
import { pick } from "@/test-fixtures/list-screen";

import {
  chooseRowAction,
  DOCUMENT_VIEWER,
  fetchDocument,
  fetchDocumentPage,
  fetchEligibleApprovers,
  openDocuments,
  openSheet,
  CAN_REASSIGN,
  reassignDocument,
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

const OMAR = "0a2b3c4d-0000-4000-8000-000000000001";
const NAMELESS = "0a2b3c4d-0000-4000-8000-000000000002";

async function openReassign(
  overrides: Parameters<typeof certificateDocument>[0] = {},
  beforeOpening: () => void = () => undefined,
) {
  const document = certificateDocument({
    status: "pending_approval",
    preparer_ids: ["user-9"],
    approvals: [
      approvalStep({ decision: "approved" }),
      approvalStep({ id: "a1a2b3c4-0000-4000-8000-000000000002", level: 2 }),
    ],
    ...overrides,
  });
  fetchDocument.mockResolvedValue(document);
  const user = await openDocuments([certificateDocumentRow({ status: "pending_approval" })]);
  beforeOpening();
  await chooseRowAction(user, "Reassign step");
  const dialog = within(await screen.findByRole("dialog", { name: "Reassign this step" }));
  return { user, dialog };
}

beforeEach(() => {
  stubDocuments();
  asUser(CAN_REASSIGN);
  fetchEligibleApprovers.mockResolvedValue([
    { id: OMAR, name: "Omar Farooq" },
    { id: NAMELESS, name: null },
  ]);
});

describe("reassigning a step", () => {
  it("gives the step to the person picked, and names nobody in the message", async () => {
    reassignDocument.mockResolvedValue(certificateDocument({ status: "pending_approval" }));
    const { user, dialog } = await openReassign();
    await waitFor(() => {
      expect(dialog.getByRole("combobox", { name: "New approver" })).toBeEnabled();
    });

    await pick(user, "New approver", "Omar Farooq");
    await user.type(dialog.getByLabelText("Reason (optional)"), "On leave");
    await user.click(dialog.getByRole("button", { name: "Reassign" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Step reassigned.");
    });
    expect(reassignDocument).toHaveBeenCalledWith(DOCUMENT_ID, {
      level: 2,
      assignee_user_id: OMAR,
      reason: "On leave",
    });
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("lists somebody with no name, and needs someone picked", async () => {
    const { user, dialog } = await openReassign();
    await waitFor(() => {
      expect(dialog.getByRole("button", { name: "Reassign" })).toBeEnabled();
    });
    await user.click(dialog.getByRole("button", { name: "Reassign" }));
    expect(await dialog.findByText("Choose who will decide this step.")).toBeInTheDocument();
    expect(reassignDocument).not.toHaveBeenCalled();

    await pick(user, "New approver", "A person with no name on record");
    await user.click(dialog.getByRole("button", { name: "Reassign" }));
    await waitFor(() => {
      expect(reassignDocument).toHaveBeenCalledWith(DOCUMENT_ID, {
        level: 2,
        assignee_user_id: NAMELESS,
        reason: "",
      });
    });
  });

  it("tells a preparer the rule before they pick, and shows the server's reason on the field", async () => {
    const rule =
      "You prepared this document, so you can reassign it only when nobody else can decide this step.";
    reassignDocument.mockRejectedValue(refusal("assignee_user_id", rule));
    const { user, dialog } = await openReassign({ preparer_ids: ["user-1"] });
    expect(await dialog.findByText(rule)).toBeInTheDocument();
    const reads = [fetchDocumentPage.mock.calls.length, fetchDocument.mock.calls.length] as const;

    await pick(user, "New approver", "Omar Farooq");
    await user.click(dialog.getByRole("button", { name: "Reassign" }));

    await waitFor(() => {
      expect(dialog.getByRole("combobox", { name: "New approver" })).toHaveAccessibleDescription(
        rule,
      );
    });
    await waitFor(() => {
      expect(fetchDocumentPage.mock.calls.length).toBeGreaterThan(reads[0]);
    });
    expect(fetchDocument.mock.calls.length).toBeGreaterThan(reads[1]);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("says nothing about preparing to somebody who didn't", async () => {
    const { dialog } = await openReassign();
    await waitFor(() => {
      expect(dialog.getByRole("button", { name: "Reassign" })).toBeEnabled();
    });

    expect(dialog.queryByText(/You prepared this document/)).not.toBeInTheDocument();
  });

  it("says when nobody can take the step", async () => {
    fetchEligibleApprovers.mockResolvedValue([]);
    const { dialog } = await openReassign();

    expect(await dialog.findByText(/Nobody can be given this step\./)).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Reassign" })).toBeDisabled();
  });

  it("says when the document was decided since the list was read", async () => {
    fetchEligibleApprovers.mockResolvedValue([]);
    const { dialog } = await openReassign({ status: "approved" });

    expect(
      await dialog.findByText("This document is no longer waiting for approval."),
    ).toBeInTheDocument();
    expect(dialog.queryByText(/Nobody can be given/)).not.toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Reassign" })).toBeDisabled();
  });

  it("says when the document moved to another step, then sends the new one", async () => {
    reassignDocument.mockRejectedValue(
      new ApiError({
        code: "conflict",
        message: "This document changed since you opened it. Load it again.",
        status: 409,
        url: "/x",
      }),
    );
    const { user, dialog } = await openReassign();
    await waitFor(() => {
      expect(dialog.getByRole("combobox", { name: "New approver" })).toBeEnabled();
    });
    await pick(user, "New approver", "Omar Farooq");
    fetchDocument.mockResolvedValue(
      certificateDocument({
        status: "pending_approval",
        preparer_ids: ["user-1"],
        approvals: [approvalStep({ level: 3 })],
      }),
    );
    await user.click(dialog.getByRole("button", { name: "Reassign" }));

    expect(await dialog.findByText(/changed since you opened it/)).toBeInTheDocument();
    expect(reassignDocument).toHaveBeenLastCalledWith(
      DOCUMENT_ID,
      expect.objectContaining({ level: 2 }),
    );
    // The reloaded document names the viewer as a preparer, which the dialog shows.
    expect(await dialog.findByText(/You prepared this document/)).toBeInTheDocument();
    await user.click(dialog.getByRole("button", { name: "Reassign" }));
    await waitFor(() => {
      expect(reassignDocument).toHaveBeenLastCalledWith(
        DOCUMENT_ID,
        expect.objectContaining({ level: 3 }),
      );
    });
  });

  it("can't be sent before the document says which step waits", async () => {
    const { user, dialog } = await openReassign({}, () => {
      fetchDocument.mockRejectedValueOnce(new Error("offline"));
    });

    expect(
      await dialog.findByText("The people who can decide this step couldn't be loaded."),
    ).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Reassign" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(dialog.getByRole("button", { name: "Reassign" })).toBeEnabled();
    });
  });

  it("says when the people couldn't be loaded, and loads them when asked again", async () => {
    fetchEligibleApprovers.mockRejectedValueOnce(new Error("offline"));
    const { user, dialog } = await openReassign();

    expect(
      await dialog.findByText("The people who can decide this step couldn't be loaded."),
    ).toBeInTheDocument();
    expect(dialog.getByRole("button", { name: "Reassign" })).toBeDisabled();
    await user.click(dialog.getByRole("button", { name: "Try again" }));

    await waitFor(() => {
      expect(dialog.getByRole("combobox", { name: "New approver" })).toBeEnabled();
    });
  });
});

describe("who is offered it", () => {
  it.each([
    ["a viewer, on a waiting document", DOCUMENT_VIEWER, "pending_approval"],
    ["someone who can reassign, on a draft", CAN_REASSIGN, "draft"],
    ["someone who can reassign, on an approved document", CAN_REASSIGN, "approved"],
  ] as const)("not %s", async (_label, keys, status) => {
    asUser([...keys]);
    const { sheet } = await openSheet({ status });

    expect(sheet.queryByRole("button", { name: "Reassign step" })).not.toBeInTheDocument();
  });

  it("someone who can reassign, from the sheet of a waiting document", async () => {
    const { sheet } = await openSheet({ status: "pending_approval" });

    expect(sheet.getByRole("button", { name: "Reassign step" })).toBeInTheDocument();
    expect(sheet.queryByRole("button", { name: "Cancel document" })).not.toBeInTheDocument();
  });
});
