import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import {
  button,
  refusal,
} from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  approvalStep,
  certificateDocument,
  certificateDocumentRow,
  DOCUMENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";

import {
  cancelDocument,
  chooseRowAction,
  fetchDocument,
  fetchDocumentPage,
  fetchTemplate,
  openDocuments,
  openDocumentsScreen,
  openSheet,
  stubDocuments,
  submitDocument,
  updateDocument,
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

describe("submitting", () => {
  it.each([
    [
      "went to its first approver",
      certificateDocument({ status: "pending_approval", approvals: [approvalStep()] }),
      "Sent for approval.",
    ],
    [
      "skipped a step nobody could take",
      certificateDocument({
        status: "pending_approval",
        approvals: [approvalStep({ decision: "skipped" }), approvalStep({ level: 2 })],
      }),
      "Sent for approval. Steps nobody could take were skipped.",
    ],
    [
      "was approved at once",
      certificateDocument({ status: "approved" }),
      "Approved. This template needs no approval.",
    ],
  ])("says the document %s", async (_label, submitted, message) => {
    submitDocument.mockResolvedValue(submitted);
    const user = await openDocuments();
    await chooseRowAction(user, "Submit for approval");

    await user.click(await screen.findByRole("button", { name: "Submit" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(message);
    });
    expect(submitDocument).toHaveBeenCalledWith(DOCUMENT_ID);
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
  });

  it("shows why it was refused and reloads what somebody else changed", async () => {
    submitDocument.mockRejectedValue(refusal("status", "Only a draft can be submitted."));
    const { user, sheet } = await openSheet();
    const [listReads, detailReads] = [
      fetchDocumentPage.mock.calls.length,
      fetchDocument.mock.calls.length,
    ];
    await user.click(sheet.getByRole("button", { name: "Submit for approval" }));

    await user.click(await screen.findByRole("button", { name: "Submit" }));

    expect(await screen.findByText("Only a draft can be submitted.")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchDocumentPage.mock.calls.length).toBeGreaterThan(listReads);
    });
    expect(fetchDocument.mock.calls.length).toBeGreaterThan(detailReads);
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("does nothing when backed out of", async () => {
    const user = await openDocuments();
    await chooseRowAction(user, "Submit for approval");

    await user.click(await screen.findByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(submitDocument).not.toHaveBeenCalled();
  });
});

describe("cancelling", () => {
  async function openCancel(overrides: Parameters<typeof certificateDocumentRow>[0] = {}) {
    const user = await openDocuments([certificateDocumentRow(overrides)]);
    await chooseRowAction(user, "Cancel document");
    const dialog = within(await screen.findByRole("dialog"));
    return { user, dialog };
  }

  it("takes the office's own draft without a reason", async () => {
    cancelDocument.mockResolvedValue(certificateDocument({ status: "cancelled" }));
    const { user, dialog } = await openCancel();

    await user.click(dialog.getByRole("button", { name: "Cancel document" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Document cancelled.");
    });
    expect(cancelDocument).toHaveBeenCalledWith(DOCUMENT_ID, "");
  });

  it.each([
    ["a submitted document", { status: "pending_approval" }, /Say why/],
    ["a family's request", { requested_in_portal: true }, /family that asked for it will see/],
  ] as const)("asks for a reason on %s", async (_label, overrides, intro) => {
    cancelDocument.mockResolvedValue(certificateDocument({ status: "cancelled" }));
    const { user, dialog } = await openCancel(overrides);
    expect(dialog.getByText(intro)).toBeInTheDocument();

    await user.click(dialog.getByRole("button", { name: "Cancel document" }));
    expect(await dialog.findByText("This field is required.")).toBeInTheDocument();
    expect(cancelDocument).not.toHaveBeenCalled();

    await user.type(dialog.getByLabelText("Reason"), "Asked for twice");
    await user.click(dialog.getByRole("button", { name: "Cancel document" }));
    await waitFor(() => {
      expect(cancelDocument).toHaveBeenCalledWith(DOCUMENT_ID, "Asked for twice");
    });
  });

  it("shows why it was refused and reloads the list", async () => {
    cancelDocument.mockRejectedValue(refusal("status", "This document was issued."));
    const { user, dialog } = await openCancel();
    const reads = fetchDocumentPage.mock.calls.length;

    await user.click(dialog.getByRole("button", { name: "Cancel document" }));

    expect(await dialog.findByText("This document was issued.")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchDocumentPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("does nothing when backed out of", async () => {
    const { user, dialog } = await openCancel();

    await user.click(dialog.getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(cancelDocument).not.toHaveBeenCalled();
  });
});

describe("editing a draft", () => {
  async function openEdit(overrides: Partial<ReturnType<typeof certificateDocument>> = {}) {
    fetchDocument.mockResolvedValue(certificateDocument(overrides));
    const { user, refetchAll } = await openDocumentsScreen();
    await chooseRowAction(user, "Edit");
    await screen.findByLabelText(/^Conduct/);
    return { user, refetchAll };
  }

  it("starts from the saved values and sends only what was changed", async () => {
    updateDocument.mockResolvedValue(certificateDocument());
    const { user } = await openEdit();
    expect(screen.getByLabelText(/^Conduct/)).toHaveValue("Excellent");
    expect(screen.queryByText(/The family that asked for it/)).not.toBeInTheDocument();

    await user.type(screen.getByLabelText(/^Remarks/), "Prefect");
    await user.click(button("Save"));

    await waitFor(() => {
      expect(updateDocument).toHaveBeenCalledWith(DOCUMENT_ID, {
        manual: { "manual.remarks": "Prefect" },
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Draft updated.");
  });

  it("marks each blank the office must fill, and says which are in the record", async () => {
    const { user } = await openEdit({
      requested_in_portal: true,
      purpose: "",
      merge_data: { "student.full_name": "Ayesha Khan" },
      missing_fields: ["student.father_name", "manual.conduct", "document.purpose"],
    });

    expect(screen.getByText(/Blank in the person's record: Father's name\./)).toBeInTheDocument();
    expect(screen.getAllByText(/^Still blank\./)).toHaveLength(2);
    expect(screen.getByLabelText(/^Purpose/)).toHaveAccessibleDescription(
      /The family that asked for it will see this\./,
    );

    await user.type(screen.getByLabelText(/^Conduct/), "Good");
    expect(screen.getAllByText(/^Still blank\./)).toHaveLength(1);
  });

  it("shows every blank the server names at once, each on its input or at the top", async () => {
    updateDocument.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: "The request could not be processed.",
        status: 422,
        url: "/generated-documents/1",
        details: [
          { field: "student.father_name", issue: "Father's name has no value." },
          { field: "manual.conduct", issue: "Conduct has no value." },
          { field: "purpose", issue: "Purpose has no value." },
        ],
      }),
    );
    const { user } = await openEdit({
      purpose: "",
      merge_data: { "student.full_name": "Ayesha Khan" },
      missing_fields: ["student.father_name", "manual.conduct", "document.purpose"],
    });

    await user.click(button("Save"));

    expect(await screen.findByText("Father's name has no value.")).toBeInTheDocument();
    expect(screen.getByLabelText(/^Conduct/)).toHaveAccessibleDescription(/Conduct has no value\./);
    expect(screen.getByLabelText(/^Purpose/)).toHaveAccessibleDescription(/Purpose has no value\./);
  });

  it("shows that somebody else submitted it first, and reloads the list", async () => {
    updateDocument.mockRejectedValue(refusal("status", "Only a draft can be edited."));
    const { user } = await openEdit();
    const reads = fetchDocumentPage.mock.calls.length;

    await user.click(button("Save"));

    expect(await screen.findByText("Only a draft can be edited.")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchDocumentPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  describe("that somebody else changed meanwhile", () => {
    const NOTICE = /This draft was changed somewhere else after you opened it/;
    const theirs = () =>
      certificateDocument({
        merge_data: { ...certificateDocument().merge_data, "manual.conduct": "Fair" },
        updated_at: "2026-12-12T08:00:00Z",
      });

    it("takes the change into a form with nothing typed", async () => {
      const { refetchAll } = await openEdit();

      fetchDocument.mockResolvedValue(theirs());
      await refetchAll();

      await waitFor(() => {
        expect(screen.getByLabelText(/^Conduct/)).toHaveValue("Fair");
      });
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
    });

    it("leaves typed values alone until the user loads the change", async () => {
      updateDocument.mockRejectedValue(refusal("status", "Only a draft can be edited."));
      const { user } = await openEdit();
      await user.type(screen.getByLabelText(/^Remarks/), "Prefect");
      fetchDocument.mockResolvedValue(theirs());
      await user.click(button("Save"));

      expect(await screen.findByText(NOTICE)).toBeInTheDocument();
      expect(screen.getByLabelText(/^Conduct/)).toHaveValue("Excellent");
      expect(screen.getByLabelText(/^Remarks/)).toHaveValue("Prefect");
      expect(screen.getByText("Only a draft can be edited.")).toBeInTheDocument();

      await user.click(button("Load the changes"));

      expect(screen.getByLabelText(/^Conduct/)).toHaveValue("Fair");
      expect(screen.getByLabelText(/^Remarks/)).toHaveValue("");
      expect(screen.queryByText(NOTICE)).not.toBeInTheDocument();
      expect(screen.queryByText("Only a draft can be edited.")).not.toBeInTheDocument();
    });
  });

  it("doesn't open on the copy already read when reading it again fails", async () => {
    const { user, sheet } = await openSheet();
    fetchDocument.mockRejectedValue(new Error("offline"));

    await user.click(sheet.getByRole("button", { name: "Edit" }));

    const dialog = within(await screen.findByRole("dialog", { name: "Edit draft" }));
    expect(await dialog.findByText("The document couldn't be loaded.")).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Conduct/)).not.toBeInTheDocument();
  });

  it("keeps what was typed when a later read fails", async () => {
    const { user, refetchAll } = await openEdit();
    await user.type(screen.getByLabelText(/^Remarks/), "Prefect");

    fetchDocument.mockRejectedValue(new Error("offline"));
    await refetchAll();

    expect(screen.getByLabelText(/^Remarks/)).toHaveValue("Prefect");
  });

  it.each([
    ["the draft", () => fetchDocument.mockRejectedValue(new Error("offline"))],
    ["its template", () => fetchTemplate.mockRejectedValue(new Error("offline"))],
  ])("says so when %s can't be read, and closes", async (_label, breakRead) => {
    breakRead();
    const user = await openDocuments();
    await chooseRowAction(user, "Edit");

    expect(await screen.findByText("The document couldn't be loaded.")).toBeInTheDocument();
    const dialog = within(screen.getByRole("dialog"));
    const [close] = dialog.getAllByRole("button", { name: "Close" });
    if (close) await user.click(close);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
  });
});
