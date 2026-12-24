import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { refusal } from "@/features/certificates/templates/__tests__/certificates-test-support";
import {
  bulkOutcome,
  certificateDocumentRow,
  DOCUMENT_ID,
  OTHER_DOCUMENT_ID,
} from "@/services/modules/certificate-documents/__tests__/certificate-documents-fixtures";

import {
  bulkSubmitDocuments,
  fetchDocumentPage,
  openDocuments,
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

const FIRST = "Good character for Ayesha Khan";
const SECOND = "Good character for Zain Ali";

/** Ticks both drafts and opens the confirmation. */
async function openBulkSubmit() {
  const user = await openDocuments([
    certificateDocumentRow(),
    certificateDocumentRow({ id: OTHER_DOCUMENT_ID, subject_name: "Zain Ali" }),
  ]);
  await user.click(screen.getByRole("checkbox", { name: `Select ${FIRST}` }));
  await user.click(screen.getByRole("checkbox", { name: `Select ${SECOND}` }));
  await user.click(screen.getByRole("button", { name: "Submit selected" }));
  const dialog = within(
    await screen.findByRole("dialog", { name: "Submit 2 drafts for approval?" }),
  );
  return { user, dialog };
}

beforeEach(() => {
  stubDocuments();
});

describe("submitting the ticked drafts", () => {
  it.each([
    [
      "all sent",
      [bulkOutcome(), bulkOutcome({ id: OTHER_DOCUMENT_ID })],
      "2 documents sent for approval.",
    ],
    [
      "all approved at once",
      [
        bulkOutcome({ outcome: "approved" }),
        bulkOutcome({ id: OTHER_DOCUMENT_ID, outcome: "approved" }),
      ],
      "2 documents approved: their templates need no approval.",
    ],
    [
      "some of each",
      [bulkOutcome({ outcome: "approved" }), bulkOutcome({ id: OTHER_DOCUMENT_ID })],
      "1 sent for approval and 1 approved at once, as their templates need no approval.",
    ],
  ])("says what happened and unticks them: %s", async (_label, outcomes, message) => {
    bulkSubmitDocuments.mockResolvedValue(outcomes);
    const { user, dialog } = await openBulkSubmit();

    await user.click(dialog.getByRole("button", { name: "Submit" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith(message);
    });
    expect(bulkSubmitDocuments.mock.calls[0]?.[0]).toEqual([DOCUMENT_ID, OTHER_DOCUMENT_ID]);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(screen.queryByText(/selected, at most/)).not.toBeInTheDocument();
  });

  it("names each draft left out with the reason, and keeps it ticked", async () => {
    bulkSubmitDocuments.mockResolvedValue([
      bulkOutcome(),
      bulkOutcome({
        id: OTHER_DOCUMENT_ID,
        outcome: "refused",
        code: "domain_rule_violation",
        message: "Conduct has no value.",
      }),
    ]);
    const { user, dialog } = await openBulkSubmit();

    await user.click(dialog.getByRole("button", { name: "Submit" }));

    expect(await dialog.findByText("1 document sent for approval.")).toBeInTheDocument();
    const item = within(dialog.getByRole("listitem"));
    expect(item.getByText(SECOND)).toBeInTheDocument();
    expect(item.getByText("Conduct has no value.")).toBeInTheDocument();
    expect(toast.success).not.toHaveBeenCalled();

    const [close] = dialog.getAllByRole("button", { name: "Close" });
    if (close) await user.click(close);
    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(screen.getByRole("checkbox", { name: `Select ${FIRST}` })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: `Select ${SECOND}` })).toBeChecked();
  });

  it("explains a draft that is gone, which the server gives no message for", async () => {
    bulkSubmitDocuments.mockResolvedValue([
      bulkOutcome({ outcome: "not_found" }),
      bulkOutcome({ id: OTHER_DOCUMENT_ID, outcome: "not_found" }),
    ]);
    const { user, dialog } = await openBulkSubmit();

    await user.click(dialog.getByRole("button", { name: "Submit" }));

    expect(await dialog.findByText("2 documents were left as they were.")).toBeInTheDocument();
    expect(dialog.getAllByText("This document is gone, or you can no longer see it.")).toHaveLength(
      2,
    );
    expect(dialog.queryByText(/sent for approval\./)).not.toBeInTheDocument();
  });

  it("shows a refusal of the whole request, and reloads the list", async () => {
    bulkSubmitDocuments.mockRejectedValue(refusal("ids", "Send at most 100 ids."));
    const { user, dialog } = await openBulkSubmit();
    const reads = fetchDocumentPage.mock.calls.length;

    await user.click(dialog.getByRole("button", { name: "Submit" }));

    expect(await dialog.findByText("Send at most 100 ids.")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchDocumentPage.mock.calls.length).toBeGreaterThan(reads);
    });
  });
});
