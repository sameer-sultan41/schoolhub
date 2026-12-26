import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { ApiError } from "@/services";
import { LEAVE_BALANCES_QUERY_MODULE } from "@/services/modules/leave-balances/leave-balances-constant";
import { STAFF_LEAVE_QUERY_MODULE } from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import { queuedLeaveRecord, STAFF_LEAVE_ID, staffLeavePage } from "@/test-fixtures/hr-leave";
import { setUrl } from "@/test-utils";

import {
  asUser,
  fetchPage,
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
    setUrl(`/hr/approvals?queue=approved&staff=${staffId}`);
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(lastQuery()).toEqual(expect.objectContaining({ staffId }));
  });

  it("offers the staff filter only to a viewer who may search staff", async () => {
    asUser([...HR_KEYS, "staff.staff.view"]);
    await renderApprovals();
    expect(await screen.findByRole("button", { name: "Choose staff member" })).toBeInTheDocument();
  });

  it("keeps a manager without the wide read on their own queue", async () => {
    asUser(MANAGER_KEYS);
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(lastQuery()).toEqual(expect.objectContaining({ status: "pending", awaitingMe: true }));
  });

  it("takes leave back only with a reason, and reloads the list and the balances", async () => {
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
    ).toEqual([STAFF_LEAVE_QUERY_MODULE, LEAVE_BALANCES_QUERY_MODULE]);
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

    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Came to work");
    await user.click(within(dialog).getByRole("button", { name: "Take back leave" }));

    expect(
      await within(dialog).findByText("This request was already cancelled."),
    ).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "Take back leave" })).toBeDisabled();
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
