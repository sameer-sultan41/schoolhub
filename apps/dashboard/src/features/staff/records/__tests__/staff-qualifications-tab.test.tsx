import { act, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import type * as HelpersModule from "@/lib/helpers";
import { downloadFile } from "@/lib/helpers";
import { ApiError, Services } from "@/services";
import { mocked } from "@/test-fixtures/list-screen";
import { STAFF_ID, staffQualification } from "@/test-fixtures/staff-records";
import { renderWithClient } from "@/test-utils";

import { StaffQualificationsTab } from "../staff-qualifications-tab";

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
const ALL = { canView: true, canAdd: true, canEdit: true, canVerify: true };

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
    <StaffQualificationsTab staffId={STAFF_ID} access={access} />,
  );
  return Object.assign(userEvent.setup(), { queryClient });
}

describe("StaffQualificationsTab", () => {
  beforeEach(() => {
    // Only the services: `resetAllMocks` would also drop jest.setup's `matchMedia`.
    for (const fn of Object.values(api)) (fn as jest.Mock).mockReset();
    mocked(Services.files.uploadFile).mockReset();
    mocked(api.fetchStaffQualifications).mockResolvedValue([staffQualification()]);
  });

  it("lists a qualification with what is known about it", async () => {
    mocked(api.fetchStaffQualifications).mockResolvedValue([
      staffQualification(),
      staffQualification({
        id: "qual-2",
        title: "First aid",
        qualification_type: "training",
        institution: null,
        field_of_study: null,
        year_awarded: null,
        grade: null,
      }),
    ]);
    renderTab();

    expect(
      await screen.findByText("Degree · Education · University of Karachi · 2015 · A"),
    ).toBeInTheDocument();
    expect(screen.getByText("Training")).toBeInTheDocument();
  });

  it("holds Verify back, with the reason, until there is a certificate", async () => {
    mocked(api.fetchStaffQualifications).mockResolvedValue([
      staffQualification({ document_file_id: null }),
    ]);
    renderTab();

    const verify = await screen.findByRole("button", { name: "Verify B.Ed" });
    expect(verify).toBeDisabled();
    expect(verify).toHaveAccessibleDescription("Attach a certificate before verifying this.");
    expect(screen.getByRole("button", { name: "Reject B.Ed" })).toBeEnabled();
    expect(screen.queryByRole("button", { name: "Download B.Ed" })).not.toBeInTheDocument();
  });

  it("opens the certificate", async () => {
    mocked(api.getStaffQualificationUrl).mockResolvedValue("https://files.test/bed");
    const user = renderTab();

    await user.click(await screen.findByRole("button", { name: "Download B.Ed" }));

    await waitFor(() => {
      expect(downloadFile).toHaveBeenCalledWith("https://files.test/bed", "B.Ed");
    });
  });

  it("can only be closed after somebody else changed the record", async () => {
    const changed = "This record changed since you opened it. Reload it and check again.";
    mocked(api.verifyStaffQualification).mockRejectedValue(refusal(409, "", changed));
    const user = renderTab();

    await user.click(await screen.findByRole("button", { name: "Verify B.Ed" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Verify" }));

    expect(await within(dialog).findByText(changed)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Verify" })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeEnabled();
    expect(api.verifyStaffQualification).toHaveBeenCalledWith(staffQualification(), "verified");
    await waitFor(() => {
      expect(api.fetchStaffQualifications).toHaveBeenCalledTimes(2);
    });
  });

  it("shows the server's reason when the certificate no longer opens", async () => {
    const reason = "Attach the certificate before verifying this qualification.";
    mocked(api.verifyStaffQualification).mockRejectedValue(
      refusal(422, "document_file_id", reason),
    );
    const user = renderTab();

    await user.click(await screen.findByRole("button", { name: "Verify B.Ed" }));
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Verify" }));

    expect(await within(dialog).findByText(reason)).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Verify" })).toBeEnabled();
  });

  it("warns once somebody verifies the record that is being edited", async () => {
    const user = renderTab();

    await user.click(await screen.findByRole("button", { name: "Edit B.Ed" }));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).queryByText(/back to pending/)).not.toBeInTheDocument();
    mocked(api.fetchStaffQualifications).mockResolvedValue([
      staffQualification({ verification_status: "verified" }),
    ]);
    await act(() => user.queryClient.invalidateQueries());

    expect(await within(dialog).findByText(/back to pending/)).toBeInTheDocument();
  });

  it("edits only what changed, and warns that a decided record is checked again", async () => {
    mocked(api.fetchStaffQualifications).mockResolvedValue([
      staffQualification({ verification_status: "verified" }),
    ]);
    mocked(api.updateStaffQualification).mockResolvedValue(staffQualification());
    const user = renderTab();

    await user.click(await screen.findByRole("button", { name: "Edit B.Ed" }));
    const dialog = await screen.findByRole("dialog");
    expect(
      within(dialog).getByText(
        "Saving a change sends this record back to pending, to be checked again.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).getByText("Current certificate")).toBeInTheDocument();
    await user.clear(within(dialog).getByLabelText("Grade"));
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(api.updateStaffQualification).toHaveBeenCalledWith("qual-1", { grade: null });
    });
  });

  it("adds one without a certificate", async () => {
    mocked(api.addStaffQualification).mockResolvedValue(staffQualification());
    const user = renderTab();

    await user.click(await screen.findByRole("button", { name: "Add qualification" }));
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByLabelText("Title"), "M.Ed");
    await user.type(within(dialog).getByLabelText("Year awarded"), "2019");
    await user.click(within(dialog).getByRole("button", { name: "Save" }));

    await waitFor(() => {
      expect(api.addStaffQualification).toHaveBeenCalledWith(STAFF_ID, {
        qualification_type: "degree",
        title: "M.Ed",
        institution: null,
        field_of_study: null,
        year_awarded: 2019,
        grade: null,
        document_file_id: null,
      });
    });
  });

  it("offers a viewer nothing but the certificate", async () => {
    renderTab({ canView: true, canAdd: false, canEdit: false, canVerify: false });

    await screen.findByText("B.Ed");
    expect(screen.getAllByRole("button")).toHaveLength(1);
  });
});
