import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";

import { ApiError } from "@schoolhub/api-client";
import { STAFF_LEAVE_QUERY_MODULE } from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import {
  NEW_ASSIGNEE_USER_ID,
  queuedLeaveRecord,
  SECOND_STAFF_LEAVE_ID,
  secondStepLeaveRecord,
  STAFF_LEAVE_ID,
} from "@/test-fixtures/hr-leave";
import { renderWithClient, renderWithProviders } from "@/test-utils";

import { ReassignDialog } from "../reassign-dialog";
import { reassign, searchAccounts } from "./approvals-test-support";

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

const request = queuedLeaveRecord();

function renderDialog() {
  const onOpenChange = jest.fn();
  renderWithProviders(<ReassignDialog open onOpenChange={onOpenChange} request={request} />);
  return { user: userEvent.setup(), onOpenChange, dialog: screen.getByRole("dialog") };
}

describe("ReassignDialog", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    searchAccounts.mockResolvedValue([
      { userId: NEW_ASSIGNEE_USER_ID, name: "Omar Raza", employeeNumber: "EMP-0007" },
      // The submitter: the server refuses them as an assignee, so they are not offered.
      { userId: request.submitted_by, name: "Hina Aslam", employeeNumber: "EMP-0042" },
    ]);
  });

  it("reassign requires reason", async () => {
    reassign.mockResolvedValue(request);
    const { user, onOpenChange, dialog } = renderDialog();

    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));
    expect(await within(dialog).findByText("Choose who decides this step.")).toBeInTheDocument();
    expect(within(dialog).getByText("Say why the step is reassigned.")).toBeInTheDocument();

    await user.click(within(dialog).getByRole("button", { name: "Choose a person" }));
    const omar = await screen.findByRole("button", { name: /Omar Raza/ });
    expect(screen.queryByRole("button", { name: /Hina Aslam/ })).not.toBeInTheDocument();
    await user.click(omar);
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));

    // An assignee alone is not enough: the reason is still required.
    expect(await within(dialog).findByText("Say why the step is reassigned.")).toBeInTheDocument();
    expect(reassign).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Manager has left");
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));

    await waitFor(() => {
      expect(reassign).toHaveBeenCalledWith(STAFF_LEAVE_ID, {
        level: 1,
        assigneeUserId: NEW_ASSIGNEE_USER_ID,
        reason: "Manager has left",
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Step reassigned to Omar Raza.");
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("never offers the request's subject when someone else filed it", async () => {
    searchAccounts.mockResolvedValue([
      { userId: NEW_ASSIGNEE_USER_ID, name: "Omar Raza", employeeNumber: "EMP-0007" },
      { userId: request.submitted_by, name: "Hina Aslam", employeeNumber: "EMP-0042" },
      {
        userId: "55555555-aaaa-4bbb-8ccc-000000000077",
        name: "Sara Malik",
        employeeNumber: "EMP-0077",
      },
    ]);
    // Omar filed it on Hina's behalf: the server refuses both, so neither is offered.
    const onBehalf = queuedLeaveRecord({ submitted_by: NEW_ASSIGNEE_USER_ID });
    renderWithProviders(<ReassignDialog open onOpenChange={jest.fn()} request={onBehalf} />);
    const user = userEvent.setup();

    await user.click(screen.getByRole("button", { name: "Choose a person" }));

    expect(await screen.findByRole("button", { name: /Sara Malik/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Hina Aslam/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Omar Raza/ })).not.toBeInTheDocument();
  });

  it("sends the row's step level, and reloads the queue on a 409", async () => {
    const moved = "This request has moved to step 3; reload it.";
    reassign.mockRejectedValue(
      new ApiError({
        code: "conflict",
        message: moved,
        status: 409,
        url: `/staff-leave-requests/${SECOND_STAFF_LEAVE_ID}:reassign`,
        details: [],
      }),
    );
    const onOpenChange = jest.fn();
    const { queryClient } = renderWithClient(
      <ReassignDialog open onOpenChange={onOpenChange} request={secondStepLeaveRecord()} />,
    );
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    const user = userEvent.setup();
    const dialog = screen.getByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "Choose a person" }));
    await user.click(await screen.findByRole("button", { name: /Omar Raza/ }));
    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Cover");
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));

    await waitFor(() => {
      expect(invalidate).toHaveBeenCalledWith({ queryKey: [STAFF_LEAVE_QUERY_MODULE] });
    });
    expect(reassign).toHaveBeenCalledWith(SECOND_STAFF_LEAVE_ID, {
      level: 2,
      assigneeUserId: NEW_ASSIGNEE_USER_ID,
      reason: "Cover",
    });
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it("shows the server's refusal of an assignee under the picker", async () => {
    const refusal = "You cannot reassign your own leave request.";
    reassign.mockRejectedValue(
      new ApiError({
        code: "domain_rule_violation",
        message: refusal,
        status: 422,
        url: `/staff-leave-requests/${STAFF_LEAVE_ID}:reassign`,
        details: [{ field: "assignee_user_id", issue: refusal }],
      }),
    );
    const onOpenChange = jest.fn();
    const { queryClient } = renderWithClient(
      <ReassignDialog open onOpenChange={onOpenChange} request={request} />,
    );
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    const user = userEvent.setup();
    const dialog = screen.getByRole("dialog");

    await user.click(within(dialog).getByRole("button", { name: "Choose a person" }));
    await user.click(await screen.findByRole("button", { name: /Omar Raza/ }));
    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Cover");
    await user.click(within(dialog).getByRole("button", { name: "Reassign" }));

    expect(await within(dialog).findByText(refusal)).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    // A refusal of the assignee is not a stale step: the queue is not reloaded.
    expect(invalidate).not.toHaveBeenCalled();
  });
});
