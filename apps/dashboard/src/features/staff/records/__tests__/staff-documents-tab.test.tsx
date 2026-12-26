import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import type * as HelpersModule from "@/lib/helpers";
import { downloadFile } from "@/lib/helpers";
import { queryKeys } from "@/lib/query-client";
import { ApiError, Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { STAFF_ID, staffDocument } from "@/test-fixtures/staff-records";
import { renderWithClient } from "@/test-utils";

import { StaffDocumentsTab } from "../staff-documents-tab";

jest.mock("@/services", () =>
  jest
    .requireActual<{ servicesMock: (d: Record<string, string[]>) => unknown }>(
      "@/test-fixtures/services-mock",
    )
    .servicesMock({
      files: ["uploadFile"],
      staffRecords: [
        "fetchStaffDocuments",
        "addStaffDocument",
        "verifyStaffDocument",
        "deleteStaffDocument",
        "getStaffDocumentUrl",
        "fetchStaffQualifications",
        "addStaffQualification",
        "updateStaffQualification",
        "verifyStaffQualification",
        "getStaffQualificationUrl",
      ],
    }),
);

jest.mock("sonner", () => ({ toast: { success: jest.fn(), error: jest.fn() } }));

jest.mock("@/lib/helpers", () => ({
  ...jest.requireActual<typeof HelpersModule>("@/lib/helpers"),
  downloadFile: jest.fn(),
}));

const api = Services.staffRecords;
const ALL = { canView: true, canAdd: true, canVerify: true, canDelete: true };
const READ_ONLY = { canView: true, canAdd: false, canVerify: false, canDelete: false };

function refusal(status: number, field: string, issue: string): ApiError {
  return new ApiError({
    code: status === 409 ? "conflict" : "domain_rule_violation",
    message: issue,
    status,
    url: "/staff-records",
    details: status === 409 ? [] : [{ field, issue }],
  });
}

function renderTab(access = ALL) {
  const { queryClient } = renderWithClient(
    <StaffDocumentsTab staffId={STAFF_ID} access={access} />,
  );
  return { user: userEvent.setup(), invalidate: jest.spyOn(queryClient, "invalidateQueries") };
}

describe("StaffDocumentsTab", () => {
  beforeEach(() => {
    // Only the services: `resetAllMocks` would also drop jest.setup's `matchMedia`.
    for (const fn of Object.values(api)) (fn as jest.Mock).mockReset();
    mocked(Services.files.uploadFile).mockReset();
    mocked(api.fetchStaffDocuments).mockResolvedValue([staffDocument()]);
  });

  it("lists a document with its type, expiry and status", async () => {
    mocked(api.fetchStaffDocuments).mockResolvedValue([
      staffDocument({ notes: "Signed copy" }),
      staffDocument({ id: "doc-2", title: "Visa", document_type: "work_visa", expires_at: null }),
    ]);
    renderTab();

    const contract = (await screen.findByText("Contract 2026")).closest("li") as HTMLElement;
    expect(within(contract).getByText("Contract · Expires August 1st, 2027")).toBeInTheDocument();
    expect(within(contract).getByText("Signed copy")).toBeInTheDocument();
    expect(within(contract).getByText("Pending")).toBeInTheDocument();
    // A type the school added has no translation.
    expect(screen.getByText("Work visa")).toBeInTheDocument();
  });

  it("says so when there are none", async () => {
    mocked(api.fetchStaffDocuments).mockResolvedValue([]);
    renderTab();

    expect(await screen.findByText("No documents uploaded yet.")).toBeInTheDocument();
  });

  it("tells records that are not the viewer's to see apart from a failed load", async () => {
    mocked(api.fetchStaffDocuments).mockRejectedValue(refusal(404, "", "Not found."));
    renderTab();

    expect(await screen.findByText("These records are not available to you.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("offers a retry when the load fails", async () => {
    mocked(api.fetchStaffDocuments).mockRejectedValueOnce(refusal(500, "", "Server error"));
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: "Try again" }));

    expect(await screen.findByText("Contract 2026")).toBeInTheDocument();
  });

  it("offers only the download without the other keys", async () => {
    renderTab(READ_ONLY);

    await screen.findByText("Contract 2026");
    expect(screen.getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual([
      "Download Contract 2026",
    ]);
  });

  it("offers no decision on a document already decided", async () => {
    mocked(api.fetchStaffDocuments).mockResolvedValue([
      staffDocument({ verification_status: "verified" }),
    ]);
    renderTab();

    await screen.findByText("Verified");
    expect(screen.queryByRole("button", { name: /^(Verify|Reject)/ })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Delete Contract 2026" })).toBeInTheDocument();
  });

  it("asks for a fresh link on each download", async () => {
    mocked(api.getStaffDocumentUrl).mockResolvedValue("https://files.test/contract");
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: "Download Contract 2026" }));

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith("https://files.test/contract", "Contract 2026");
    });
    expect(api.getStaffDocumentUrl).toHaveBeenCalledWith("doc-1");
  });

  it("says so when the file can't be opened", async () => {
    mocked(api.getStaffDocumentUrl).mockRejectedValue(new Error("offline"));
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: "Download Contract 2026" }));

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("The file could not be opened.");
    });
    expect(downloadFile).not.toHaveBeenCalled();
  });

  it("returns the focus to the button when a decision is cancelled", async () => {
    const { user } = renderTab();

    const verify = await screen.findByRole("button", { name: "Verify Contract 2026" });
    await user.click(verify);
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel" }));

    await waitFor(() => {
      expect(verify).toHaveFocus();
    });
  });

  it("can only be closed once somebody else deleted the document", async () => {
    mocked(api.verifyStaffDocument).mockRejectedValue(refusal(404, "", "Not found."));
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: "Verify Contract 2026" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Verify" }));

    await waitFor(() => {
      expect(api.fetchStaffDocuments).toHaveBeenCalledTimes(2);
    });
    expect(within(dialog).getByRole("button", { name: "Verify" })).toBeDisabled();
  });

  it("verifies after a confirmation, and refreshes the records and the history", async () => {
    mocked(api.verifyStaffDocument).mockResolvedValue(staffDocument());
    const { user, invalidate } = renderTab();

    await user.click(await screen.findByRole("button", { name: "Verify Contract 2026" }));
    const dialog = await screen.findByRole("alertdialog", { name: "Verify Contract 2026?" });
    expect(api.verifyStaffDocument).not.toHaveBeenCalled();
    await user.click(within(dialog).getByRole("button", { name: "Verify" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(api.verifyStaffDocument).toHaveBeenCalledWith("doc-1", "verified");
    // The button that opened it goes once the document is decided.
    expect(screen.getByRole("heading", { name: "Documents" })).toHaveFocus();
    for (const queryModule of ["staff-records", "staff-history", "hr-reports"]) {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: queryKeys.module(queryModule) });
    }
  });

  it("deletes after a confirmation", async () => {
    mocked(api.deleteStaffDocument).mockResolvedValue(undefined);
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: "Delete Contract 2026" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(api.deleteStaffDocument).toHaveBeenCalledWith("doc-1");
    });
  });

  it("asks for a file before it saves", async () => {
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: "Upload document" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Title"), "CNIC");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    expect(await within(dialog).findByText("Choose a file.")).toBeInTheDocument();
    expect(api.addStaffDocument).not.toHaveBeenCalled();
  });

  it("keeps the uploaded file when the save is refused, so a retry sends the same one", async () => {
    mocked(Services.files.uploadFile).mockResolvedValue("file-9");
    mocked(api.addStaffDocument).mockRejectedValueOnce(
      refusal(422, "title", "This title is taken."),
    );
    mocked(api.addStaffDocument).mockResolvedValueOnce(staffDocument());
    const { user } = renderTab();

    await user.click(await screen.findByRole("button", { name: "Upload document" }));
    const dialog = await screen.findByRole("dialog");
    await user.upload(
      within(dialog).getByLabelText("File"),
      new File(["x"], "cnic.pdf", { type: "application/pdf" }),
    );
    expect(await within(dialog).findByText("cnic.pdf")).toBeInTheDocument();
    await user.type(within(dialog).getByLabelText("Title"), "CNIC");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));
    expect(await within(dialog).findByText("This title is taken.")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    });
    expect(Services.files.uploadFile).toHaveBeenCalledTimes(1);
    expect(Services.files.uploadFile).toHaveBeenCalledWith(expect.any(File), "staff.document");
    expect(api.addStaffDocument).toHaveBeenLastCalledWith(STAFF_ID, {
      file_id: "file-9",
      document_type: "contract",
      title: "CNIC",
      notes: null,
      expires_at: null,
    });
  });
});
