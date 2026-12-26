import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { ApiError, type Services } from "@/services";
import { HR_REPORTS_QUERY_MODULE } from "@/services/modules/hr-reports/hr-reports-constant";
import { LEAVE_BALANCES_QUERY_MODULE } from "@/services/modules/leave-balances/leave-balances-constant";
import { STAFF_ATTENDANCE_QUERY_MODULE } from "@/services/modules/staff-attendance/staff-attendance-constant";
import { STAFF_LEAVE_QUERY_MODULE } from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import { SUBSTITUTIONS_QUERY_MODULE } from "@/services/modules/teacher-substitutions/teacher-substitutions-constant";
import { queuedLeaveRecord, STAFF_LEAVE_ID, staffLeavePage } from "@/test-fixtures/hr-leave";
import { setUrl } from "@/test-utils";

import {
  asUser,
  fetchPage,
  fetchStaff,
  HR_KEYS,
  lastQuery,
  MANAGER_KEYS,
  renderApprovals,
  renderApprovalsWithClient,
  revoke,
  stubApprovals,
} from "./approvals-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ approvalsServicesMock: () => unknown }>("./approvals-services-mock")
    .approvalsServicesMock(),
);

const HR_MENU = "HR actions for the leave request of Hina Aslam";
const STAFF_FILTER = "Choose staff member";
const STAFF_SEARCHER_KEYS = [...HR_KEYS, "staff.staff.view" as const];
const approved = (overrides = {}) => queuedLeaveRecord({ status: "approved", ...overrides });

/** Opens the take-back dialog for the one approved request. */
async function openDialog(user: Awaited<ReturnType<typeof renderApprovals>>) {
  await user.click(await screen.findByRole("button", { name: HR_MENU }));
  await user.click(await screen.findByRole("menuitem", { name: "Take back leave" }));
  return screen.findByRole("dialog", { name: "Take back leave" });
}

describe("approved leave", () => {
  beforeEach(() => {
    stubApprovals();
    asUser(HR_KEYS);
    setUrl("/hr/approvals?queue=approved");
    fetchPage.mockResolvedValue(staffLeavePage([approved()]));
  });

  it("lists approved leave, newest first, without a waiting step", async () => {
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(lastQuery()).toEqual(
      expect.objectContaining({
        status: "approved",
        ordering: "-start_date",
        awaitingMe: undefined,
        staffId: undefined,
      }),
    );
    expect(screen.getByRole("table", { name: "Approved staff leave" })).toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Step" })).not.toBeInTheDocument();
    expect(screen.queryByRole("columnheader", { name: "Assigned to" })).not.toBeInTheDocument();
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("narrows to the staff member in the URL", async () => {
    const staffId = queuedLeaveRecord().staff_id;
    asUser(STAFF_SEARCHER_KEYS);
    setUrl(`/hr/approvals?queue=approved&staff=${staffId}`);
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(lastQuery()).toEqual(expect.objectContaining({ staffId }));
  });

  it("offers and applies no staff filter to a viewer who may not search staff", async () => {
    setUrl(`/hr/approvals?queue=approved&staff=${queuedLeaveRecord().staff_id}`);
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(screen.queryByRole("button", { name: STAFF_FILTER })).not.toBeInTheDocument();
    expect(lastQuery()).toEqual(expect.objectContaining({ staffId: undefined }));
  });

  it("filters by the person picked, and forgets them when the view changes", async () => {
    const staffId = queuedLeaveRecord().staff_id;
    asUser(STAFF_SEARCHER_KEYS);
    fetchStaff.mockResolvedValue({
      items: [{ id: staffId, first_name: "Omar", last_name: "Raza", designation_name: "Teacher" }],
    } as Awaited<ReturnType<typeof Services.staff.fetchStaffPage>>);
    const user = await renderApprovals();

    await user.click(await screen.findByRole("button", { name: STAFF_FILTER }));
    await user.click(await screen.findByRole("button", { name: /Omar Raza/ }));
    await waitFor(() => {
      expect(lastQuery()).toEqual(expect.objectContaining({ staffId }));
    });

    for (const view of ["All pending", "Approved"]) {
      await user.click(screen.getByRole("combobox", { name: "Show" }));
      await user.click(await screen.findByRole("option", { name: view }));
    }
    await waitFor(() => {
      expect(lastQuery()).toEqual(
        expect.objectContaining({ status: "approved", staffId: undefined }),
      );
    });
  });

  it("says so when no leave is approved", async () => {
    fetchPage.mockResolvedValue(staffLeavePage([]));
    await renderApprovals();

    expect(await screen.findByText("No approved leave")).toBeInTheDocument();
  });

  it("keeps a manager without the wide read on their own queue", async () => {
    asUser(MANAGER_KEYS);
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(lastQuery()).toEqual(expect.objectContaining({ status: "pending", awaitingMe: true }));
  });

  it("takes leave back only with a reason, and reloads everything it changed", async () => {
    revoke.mockResolvedValue(approved({ status: "cancelled" }));
    const { user, queryClient } = await renderApprovalsWithClient();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    const dialog = await openDialog(user);
    const submit = within(dialog).getByRole("button", { name: "Take back leave" });

    await user.click(submit);
    expect(await within(dialog).findByText("Say why the leave is taken back.")).toBeInTheDocument();
    expect(revoke).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Came to work");
    await user.click(submit);

    await waitFor(() => {
      expect(revoke).toHaveBeenCalledWith(STAFF_LEAVE_ID, "Came to work");
    });
    expect(revoke).toHaveBeenCalledTimes(1);
    expect(toast.success).toHaveBeenCalledWith("Leave taken back for Hina Aslam.");
    expect(
      invalidate.mock.calls.map(([filters]) => (filters as { queryKey: string[] }).queryKey[0]),
    ).toEqual([
      STAFF_LEAVE_QUERY_MODULE,
      LEAVE_BALANCES_QUERY_MODULE,
      STAFF_ATTENDANCE_QUERY_MODULE,
      HR_REPORTS_QUERY_MODULE,
      SUBSTITUTIONS_QUERY_MODULE,
    ]);
  });

  it("shows a refusal and stops a second try when the leave was already cancelled", async () => {
    revoke.mockRejectedValue(
      new ApiError({
        code: "conflict",
        message: "This request was already cancelled.",
        status: 409,
        url: "/staff-leave-requests",
      }),
    );
    const user = await renderApprovals();
    const dialog = await openDialog(user);
    const readsBefore = fetchPage.mock.calls.length;

    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Came to work");
    await user.click(within(dialog).getByRole("button", { name: "Take back leave" }));

    expect(
      await within(dialog).findByText("This request was already cancelled."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Take back leave" })).toBeDisabled();
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(readsBefore);
    });
  });

  it("keeps the dialog open and reloads the list when the request is gone", async () => {
    revoke.mockRejectedValue(
      new ApiError({
        code: "not_found",
        message: "Not found.",
        status: 404,
        url: "/staff-leave-requests",
      }),
    );
    const user = await renderApprovals();
    const dialog = await openDialog(user);
    const readsBefore = fetchPage.mock.calls.length;

    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Came to work");
    await user.click(within(dialog).getByRole("button", { name: "Take back leave" }));

    expect(await within(dialog).findByRole("alert")).toBeInTheDocument();
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(readsBefore);
    });
    expect(toast.success).not.toHaveBeenCalled();
  });

  it("does not offer it on the viewer's own leave", async () => {
    fetchPage.mockResolvedValue(staffLeavePage([approved({ subject_user_id: "user-1" })]));
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(screen.queryByRole("button", { name: HR_MENU })).not.toBeInTheDocument();
  });

  it("does not offer it without the manage key", async () => {
    asUser(["hr.leave-request.view"]);
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(screen.queryByRole("button", { name: HR_MENU })).not.toBeInTheDocument();
  });
});
