import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { LEAVE_BALANCES_QUERY_MODULE } from "@/services/modules/leave-balances/leave-balances-constant";
import { STAFF_LEAVE_QUERY_MODULE } from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import {
  ASSIGNED_ELSEWHERE,
  BALANCE_ID,
  bulkOutcome,
  queuedLeaveRecord,
  SECOND_STAFF_LEAVE_ID,
  secondStepLeaveRecord,
  STAFF_LEAVE_ID,
  staffLeavePage,
} from "@/test-fixtures/hr-leave";
import { setUrl } from "@/test-utils";

import {
  asUser,
  bulkApprove,
  decide,
  decideAsAdmin,
  fetchBalance,
  fetchDetail,
  fetchPage,
  HR_KEYS,
  lastQuery,
  renderApprovals,
  renderApprovalsWithClient,
  rowOf,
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

/** The query modules the spy was asked to invalidate, in call order. */
function invalidated(invalidate: jest.SpyInstance) {
  return invalidate.mock.calls.map(([filters]) => (filters as { queryKey: string[] }).queryKey[0]);
}

describe("ApprovalsTable", () => {
  beforeEach(stubApprovals);

  it("opens on the caller's own queue: pending, awaiting them, soonest start first", async () => {
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(lastQuery()).toEqual({
      page: 1,
      pageSize: expect.any(Number) as number,
      ordering: "start_date",
      status: "pending",
      awaitingMe: true,
    });
    const hina = rowOf("Hina Aslam");
    expect(hina.getByText("EMP-0042")).toBeInTheDocument();
    expect(hina.getByText("Casual leave")).toBeInTheDocument();
    expect(hina.getByText("3")).toBeInTheDocument();
    expect(hina.getByText("1 of 1")).toBeInTheDocument();
    expect(hina.getByText("Farah Javed")).toBeInTheDocument();
    // A manager has no wide read, so there is no queue to switch to, and no HR menu.
    expect(screen.queryByRole("combobox", { name: "Show" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^HR actions/ })).not.toBeInTheDocument();
  });

  it("reject requires comment", async () => {
    decide.mockResolvedValue(queuedLeaveRecord({ status: "rejected" }));
    const user = await renderApprovals();

    await user.click(
      await screen.findByRole("button", { name: "Reject the leave request for Hina Aslam" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Reject leave request" });
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));

    expect(await within(dialog).findByText("Add a comment saying why.")).toBeInTheDocument();
    expect(decide).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole("textbox", { name: "Comment" }), "Exams week");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(decide).toHaveBeenCalledWith(STAFF_LEAVE_ID, "reject", 1, "Exams week");
    });
    expect(toast.success).toHaveBeenCalledWith("Leave request rejected.");
  });

  it("queue refreshes after decision", async () => {
    decide.mockResolvedValue(queuedLeaveRecord({ status: "approved" }));
    const { user, queryClient } = await renderApprovalsWithClient();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    await screen.findByText("Hina Aslam");
    const readsBefore = fetchPage.mock.calls.length;

    await user.click(
      screen.getByRole("button", { name: "Approve the leave request for Hina Aslam" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Approve leave request" });
    // An approval's comment is optional.
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(decide).toHaveBeenCalledWith(STAFF_LEAVE_ID, "approve", 1, "");
    });
    await waitFor(() => {
      expect(fetchPage.mock.calls.length).toBeGreaterThan(readsBefore);
    });
    expect(invalidated(invalidate)).toEqual([
      STAFF_LEAVE_QUERY_MODULE,
      LEAVE_BALANCES_QUERY_MODULE,
    ]);
    expect(toast.success).toHaveBeenCalledWith("Leave approved.");
  });

  it("says when an approval moved the request to its next step", async () => {
    decide.mockResolvedValue(queuedLeaveRecord({ current_approval_level: 2 }));
    const user = await renderApprovals();

    await user.click(
      await screen.findByRole("button", { name: "Approve the leave request for Hina Aslam" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Approve leave request" });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("Approved. The request now waits for step 2.");
    });
  });

  it("approves with the step level the row shows", async () => {
    fetchPage.mockResolvedValue(staffLeavePage([queuedLeaveRecord(), secondStepLeaveRecord()]));
    decide.mockResolvedValue(secondStepLeaveRecord({ status: "approved" }));
    const user = await renderApprovals();

    await user.click(
      await screen.findByRole("button", { name: "Approve the leave request for Bilal Ahmed" }),
    );
    const dialog = await screen.findByRole("dialog", { name: "Approve leave request" });
    await user.click(within(dialog).getByRole("button", { name: "Approve" }));

    await waitFor(() => {
      expect(decide).toHaveBeenCalledWith(SECOND_STAFF_LEAVE_ID, "approve", 2, "");
    });
  });

  it("bulk approve reports partial failures", async () => {
    // Bilal's row is at step 2: each item carries the level its own row shows.
    fetchPage.mockResolvedValue(staffLeavePage([queuedLeaveRecord(), secondStepLeaveRecord()]));
    bulkApprove.mockResolvedValue([
      bulkOutcome(),
      bulkOutcome({
        id: SECOND_STAFF_LEAVE_ID,
        outcome: "refused",
        code: "domain_rule_violation",
        message: ASSIGNED_ELSEWHERE,
      }),
    ]);
    const { user, queryClient } = await renderApprovalsWithClient();
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    await screen.findByText("Hina Aslam");

    await user.click(rowOf("Hina Aslam").getByRole("checkbox"));
    await user.click(rowOf("Bilal Ahmed").getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "Approve selected (2)" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve 2 requests" });
    await user.type(within(dialog).getByRole("textbox", { name: "Comment (optional)" }), "Fine");
    await user.click(within(dialog).getByRole("button", { name: "Approve all" }));

    await waitFor(() => {
      expect(bulkApprove).toHaveBeenCalledWith(
        [
          { id: STAFF_LEAVE_ID, level: 1 },
          { id: SECOND_STAFF_LEAVE_ID, level: 2 },
        ],
        "Fine",
      );
    });
    expect(
      await within(dialog).findByText("1 of 2 approved. The rest were not changed."),
    ).toBeInTheDocument();
    const results = within(within(dialog).getByRole("region", { name: "Results" }));
    expect(results.getByText("Hina Aslam").closest("li")).toHaveTextContent("Approved");
    const refused = results.getByText("Bilal Ahmed").closest("li");
    expect(refused).toHaveTextContent("Refused");
    expect(refused).toHaveTextContent(ASSIGNED_ELSEWHERE);
    // The dialog stays open on the results, with nothing left to send.
    expect(within(dialog).getByRole("button", { name: "Approve all" })).toBeDisabled();
    expect(toast.success).not.toHaveBeenCalled();
    expect(invalidated(invalidate)).toEqual([
      STAFF_LEAVE_QUERY_MODULE,
      LEAVE_BALANCES_QUERY_MODULE,
    ]);
  });

  it("closes a bulk approval that approved every request, with a toast", async () => {
    bulkApprove.mockResolvedValue([
      bulkOutcome(),
      bulkOutcome({ id: SECOND_STAFF_LEAVE_ID, outcome: "pending" }),
    ]);
    const user = await renderApprovals();
    await screen.findByText("Hina Aslam");

    await user.click(screen.getByRole("checkbox", { name: "Select every request on this page" }));
    await user.click(screen.getByRole("button", { name: "Approve selected (2)" }));
    const dialog = await screen.findByRole("dialog", { name: "Approve 2 requests" });
    await user.click(within(dialog).getByRole("button", { name: "Approve all" }));

    await waitFor(() => {
      expect(toast.success).toHaveBeenCalledWith("2 requests approved.");
    });
    await waitFor(() => {
      expect(screen.queryByRole("dialog", { name: "Approve 2 requests" })).not.toBeInTheDocument();
    });
    expect(screen.queryByRole("button", { name: /^Approve selected/ })).not.toBeInTheDocument();
  });

  it("holds a bulk approval of more requests than the server takes at once", async () => {
    const many = Array.from({ length: 51 }, (_, index) =>
      queuedLeaveRecord({
        id: `99999999-aaaa-4bbb-8ccc-${String(index + 100).padStart(12, "0")}`,
        staff_name: `Staff ${String(index)}`,
      }),
    );
    fetchPage.mockResolvedValue(staffLeavePage(many));
    const user = await renderApprovals();
    await screen.findByText("Staff 0");

    await user.click(screen.getByRole("checkbox", { name: "Select every request on this page" }));

    expect(screen.getByRole("button", { name: "Approve selected (51)" })).toBeDisabled();
    expect(screen.getByText("Select at most 50 requests to approve at once.")).toBeInTheDocument();
  });

  it("shows the coverage warning the server adds, and no balance to a manager", async () => {
    fetchDetail.mockResolvedValue({
      ...queuedLeaveRecord(),
      coverage_risk: {
        department_id: "x",
        day: "2026-12-15",
        staff_total: 10,
        away_if_approved: 4,
        ratio: 0.6,
        below_threshold: true,
      },
    });
    const user = await renderApprovals();

    await user.click(await screen.findByText("Hina Aslam"));
    const sheet = await screen.findByRole("dialog", { name: "Leave request for Hina Aslam" });
    expect(
      await within(sheet).findByText(/^Coverage risk on .*: 4 of 10 staff in the department/),
    ).toBeInTheDocument();
    expect(within(sheet).getByText("Advisory")).toBeInTheDocument();
    expect(within(sheet).getByText("Family wedding")).toBeInTheDocument();
    expect(within(sheet).getByText("Manager: Farah Javed")).toBeInTheDocument();
    // A manager may not read another person's balance, so it is not asked for.
    expect(fetchBalance).not.toHaveBeenCalled();
    expect(within(sheet).queryByText("Balance")).not.toBeInTheDocument();
  });

  it("shows nothing about coverage when the server sends none", async () => {
    const user = await renderApprovals();

    await user.click(await screen.findByText("Hina Aslam"));
    const sheet = await screen.findByRole("dialog", { name: "Leave request for Hina Aslam" });
    await waitFor(() => {
      expect(fetchDetail).toHaveBeenCalledWith(STAFF_LEAVE_ID);
    });
    expect(within(sheet).queryByText(/Coverage/)).not.toBeInTheDocument();
    expect(within(sheet).queryByText("Advisory")).not.toBeInTheDocument();
  });
});

describe("ApprovalsTable, as HR", () => {
  beforeEach(() => {
    stubApprovals();
    asUser(HR_KEYS);
  });

  it("shows the balance a request draws on", async () => {
    fetchBalance.mockResolvedValue({
      id: BALANCE_ID,
      staff_id: queuedLeaveRecord().staff_id,
      staff_name: "Hina Aslam",
      staff_user_id: null,
      leave_type_id: queuedLeaveRecord().leave_type_id,
      leave_type_name: "Casual leave",
      leave_policy_id: "12121212-aaaa-4bbb-8ccc-000000000001",
      period_start: "2026-08-01",
      period_end: "2027-07-31",
      entitled_days: "12.0",
      used_days: "1.0",
      pending_days: "3.0",
      available_days: 8,
      created_at: "2026-08-01T00:00:00Z",
      updated_at: "2026-12-10T08:00:00Z",
    });
    const user = await renderApprovals();

    await user.click(await screen.findByText("Hina Aslam"));
    const sheet = await screen.findByRole("dialog", { name: "Leave request for Hina Aslam" });
    expect(await within(sheet).findByText("Balance")).toBeInTheDocument();
    expect(fetchBalance).toHaveBeenCalledWith(BALANCE_ID);
    expect(within(sheet).getByText("Available").nextElementSibling).toHaveTextContent("8");
    expect(within(sheet).getByText("Entitled").nextElementSibling).toHaveTextContent("12");
  });

  it("switches to every pending request, where only the override is offered", async () => {
    setUrl("/hr/approvals?queue=all");
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(lastQuery()).toEqual(
      expect.objectContaining({ awaitingMe: undefined, status: "pending" }),
    );
    expect(screen.getByRole("combobox", { name: "Show" })).toHaveTextContent("All pending");
    expect(screen.queryByRole("checkbox")).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Approve the leave request for Hina Aslam" }),
    ).not.toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "HR actions for the leave request of Hina Aslam" }),
    ).toBeInTheDocument();
  });

  it("offers no override on a request HR filed", async () => {
    setUrl("/hr/approvals?queue=all");
    fetchPage.mockResolvedValue(staffLeavePage([queuedLeaveRecord({ submitted_by: "user-1" })]));
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(screen.queryByRole("button", { name: /^HR actions/ })).not.toBeInTheDocument();
  });

  it("offers no decision or override on a request the viewer is the subject of", async () => {
    asUser(HR_KEYS);
    // Filed on the viewer's behalf by someone else: only `subject_user_id` says it is theirs.
    fetchPage.mockResolvedValue(staffLeavePage([queuedLeaveRecord({ subject_user_id: "user-1" })]));
    await renderApprovals();

    await screen.findByText("Hina Aslam");
    expect(
      screen.queryByRole("button", { name: "Approve the leave request for Hina Aslam" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Reject the leave request for Hina Aslam" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^HR actions/ })).not.toBeInTheDocument();
  });

  it("decides as administrator only with a reason, at the step the row shows", async () => {
    setUrl("/hr/approvals?queue=all");
    fetchPage.mockResolvedValue(staffLeavePage([queuedLeaveRecord(), secondStepLeaveRecord()]));
    decideAsAdmin.mockResolvedValue(secondStepLeaveRecord({ status: "rejected" }));
    const user = await renderApprovals();

    await user.click(
      await screen.findByRole("button", {
        name: "HR actions for the leave request of Bilal Ahmed",
      }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Reject as administrator" }));
    const dialog = await screen.findByRole("dialog", { name: "Reject as administrator" });
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));

    expect(
      await within(dialog).findByText("Say why you are deciding this step."),
    ).toBeInTheDocument();
    expect(decideAsAdmin).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Manager has left");
    await user.click(within(dialog).getByRole("button", { name: "Reject" }));

    await waitFor(() => {
      expect(decideAsAdmin).toHaveBeenCalledWith(SECOND_STAFF_LEAVE_ID, {
        level: 2,
        approve: false,
        note: "Manager has left",
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Decision recorded.");
  });

  it("opens the reassignment from the override menu", async () => {
    setUrl("/hr/approvals?queue=all");
    const user = await renderApprovals();

    await user.click(
      await screen.findByRole("button", { name: "HR actions for the leave request of Hina Aslam" }),
    );
    await user.click(await screen.findByRole("menuitem", { name: "Reassign step" }));

    expect(await screen.findByRole("dialog", { name: "Reassign step" })).toBeInTheDocument();
  });
});
