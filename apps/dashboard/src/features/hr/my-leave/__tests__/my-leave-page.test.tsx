import { ApiError } from "@schoolhub/api-client";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { PermissionKey } from "@schoolhub/types";

import { Services, type SchoolSettingsRecord } from "@/services";
import {
  DECIDED_LEAVE_ID,
  leaveBalance,
  STARTED_LEAVE_ID,
  staffLeavePage,
  staffLeaveRecord,
  staffLeaveType,
  staffStep,
} from "@/test-fixtures/hr-leave";
import { lastArg, mocked } from "@/test-fixtures/list-screen";
import { atTwoInTheMorningInKarachi, SCHOOL_TODAY } from "@/test-fixtures/school-clock";
import { USER_LOADED, UserLoaded } from "@/test-fixtures/user-loaded";
import { queryKeys } from "@/lib/query-client";
import {
  LEAVE_BALANCES_LIST_RESOURCE,
  LEAVE_BALANCES_QUERY_MODULE,
} from "@/services/modules/leave-balances/leave-balances-constant";
import { STAFF_LEAVE_QUERY_MODULE } from "@/services/modules/staff-leave-requests/staff-leave-requests-constant";
import { buildUser, renderWithClient, renderWithProviders, setUrl } from "@/test-utils";

import { BalanceCards } from "../balance-cards";
import { MyLeavePage } from "../my-leave-page";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ myLeaveServicesMock: () => unknown }>("./my-leave-services-mock")
    .myLeaveServicesMock(),
);

const STAFF_KEYS: PermissionKey[] = [
  "hr.leave-request.create",
  "hr.leave-request.update",
  "hr.leave-balance.view",
];

const fetchPage = mocked(Services.staffLeaveRequests.fetchStaffLeavePage);

/** Pending, a long way off: cancellable. */
const upcoming = staffLeaveRecord();
/** Started already (and still pending): the server refuses a cancel on or after the start. */
const started = staffLeaveRecord({
  id: STARTED_LEAVE_ID,
  leave_type_name: "Sick leave",
  start_date: "2020-01-06",
  end_date: "2020-01-07",
});
/** Rejected: nothing to cancel. */
const rejected = staffLeaveRecord({
  id: DECIDED_LEAVE_ID,
  leave_type_name: "Study leave",
  status: "rejected",
  approvals: [staffStep({ decision: "rejected", decided_at: "2026-12-02T09:00:00Z" })],
});

function asUser(keys: PermissionKey[]) {
  mocked(Services.auth.fetchCurrentUser).mockResolvedValue(buildUser(keys));
}

async function renderPage() {
  renderWithProviders(
    <>
      <UserLoaded />
      <MyLeavePage />
    </>,
  );
  await screen.findByText(USER_LOADED);
  return userEvent.setup();
}

const cancelName = (type: string, from: string) => `Cancel the ${type} request from ${from}`;

describe("MyLeavePage", () => {
  afterEach(() => {
    jest.useRealTimers();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    setUrl("/hr/my-leave");
    asUser(STAFF_KEYS);
    fetchPage.mockResolvedValue(staffLeavePage([upcoming, started, rejected]));
    mocked(Services.leaveBalances.fetchLeaveBalances).mockResolvedValue([leaveBalance()]);
    mocked(Services.leaveRequests.fetchLeaveTypes).mockResolvedValue([staffLeaveType()]);
  });

  it("caches the caller's own balances apart from an unfiltered balances list", async () => {
    const { queryClient } = renderWithClient(<BalanceCards />);

    await screen.findByRole("region", { name: "Balances" });
    await waitFor(() => {
      expect(Services.leaveBalances.fetchLeaveBalances).toHaveBeenCalledWith({ mine: true });
    });
    const keys = queryClient
      .getQueryCache()
      .findAll({ queryKey: queryKeys.module(LEAVE_BALANCES_QUERY_MODULE) })
      .map((query) => query.queryKey);
    expect(keys).toHaveLength(1);
    expect(keys[0]).not.toEqual(
      queryKeys.list(LEAVE_BALANCES_QUERY_MODULE, LEAVE_BALANCES_LIST_RESOURCE),
    );
  });

  it("shows each balance's available days, and the figures behind them", async () => {
    await renderPage();

    const balances = await screen.findByRole("region", { name: "Balances" });
    const card = await within(balances).findByRole("listitem");
    expect(card).toHaveTextContent("Annual leave");
    expect(within(card).getByText("8")).toBeInTheDocument();
    expect(within(card).getByText("days available")).toBeInTheDocument();
    expect(within(card).getByText("2 used, 2 pending, of 12")).toBeInTheDocument();
  });

  it("asks for the newest requests first, every status", async () => {
    await renderPage();

    await screen.findByRole("table", { name: "My leave requests" });
    expect(lastArg(fetchPage)).toMatchObject({ page: 1, ordering: "-start_date" });
    expect(lastArg(fetchPage)).toMatchObject({ status: undefined, leaveTypeId: undefined });
  });

  it("asks for the caller's own requests and balances only", async () => {
    await renderPage();

    await screen.findByRole("table", { name: "My leave requests" });
    // Without `mine` the endpoints also return an approver's and HR's rows.
    expect(lastArg(fetchPage)).toMatchObject({ mine: true });
    await waitFor(() => {
      expect(Services.leaveBalances.fetchLeaveBalances).toHaveBeenCalledWith({ mine: true });
    });
  });

  it("names who the request waits on", async () => {
    await renderPage();

    const row = await screen.findByRole("row", { name: /^Annual leave/ });
    expect(within(row).getByText("Step 1 of 1: Imran Siddiqui")).toBeInTheDocument();
  });

  it("cancel hidden on started requests", async () => {
    await renderPage();

    expect(
      await screen.findByRole("button", { name: cancelName("Annual leave", "March 10th, 2099") }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: cancelName("Sick leave", "January 6th, 2020") }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: cancelName("Study leave", "March 10th, 2099") }),
    ).not.toBeInTheDocument();
  });

  it("hides cancel on leave starting on the school's today, though UTC calls it tomorrow", async () => {
    atTwoInTheMorningInKarachi();
    asUser([...STAFF_KEYS, "school.settings.view"]);
    fetchPage.mockResolvedValue(
      staffLeavePage([upcoming, { ...started, start_date: SCHOOL_TODAY, end_date: SCHOOL_TODAY }]),
    );
    await renderPage();

    await screen.findByRole("button", { name: cancelName("Annual leave", "March 10th, 2099") });
    await waitFor(() => {
      expect(
        screen.queryByRole("button", { name: cancelName("Sick leave", "December 21st, 2026") }),
      ).not.toBeInTheDocument();
    });
    expect(screen.getByRole("row", { name: /^Sick leave/ })).toBeInTheDocument();
  });

  it("offers no cancel until the school's date is known", async () => {
    let answer: (settings: SchoolSettingsRecord) => void = () => undefined;
    mocked(Services.schoolSettings.fetchSchoolSettings).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    asUser([...STAFF_KEYS, "school.settings.view"]);
    await renderPage();

    await screen.findByRole("row", { name: /^Annual leave/ });
    const cancel = cancelName("Annual leave", "March 10th, 2099");
    expect(screen.queryByRole("button", { name: cancel })).not.toBeInTheDocument();

    answer({ timezone: "Asia/Karachi" } as SchoolSettingsRecord);
    expect(await screen.findByRole("button", { name: cancel })).toBeInTheDocument();
  });

  it("cancels once confirmed, refreshes the requests and balances, and closes", async () => {
    mocked(Services.staffLeaveRequests.cancelStaffLeave).mockResolvedValueOnce({
      ...upcoming,
      status: "cancelled",
    });
    const { queryClient } = renderWithClient(
      <>
        <UserLoaded />
        <MyLeavePage />
      </>,
    );
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    await screen.findByText(USER_LOADED);
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole("button", { name: cancelName("Annual leave", "March 10th, 2099") }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));

    await waitFor(() => {
      expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    });
    expect(Services.staffLeaveRequests.cancelStaffLeave).toHaveBeenCalledWith(upcoming.id);
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.module(STAFF_LEAVE_QUERY_MODULE),
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.module(LEAVE_BALANCES_QUERY_MODULE),
    });
  });

  it("shows a cancel refusal inline, in the open dialog", async () => {
    mocked(Services.staffLeaveRequests.cancelStaffLeave).mockRejectedValueOnce(
      new ApiError({
        code: "domain_rule_violation",
        message: "Leave can only be cancelled before it starts (§6).",
        status: 422,
        url: "/staff-leave-requests",
        details: [
          { field: "start_date", issue: "Leave can only be cancelled before it starts (§6)." },
        ],
      }),
    );
    const user = await renderPage();

    await user.click(
      await screen.findByRole("button", { name: cancelName("Annual leave", "March 10th, 2099") }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));

    expect(await within(dialog).findByText(/only be cancelled before it starts/)).toBeVisible();
    expect(Services.staffLeaveRequests.cancelStaffLeave).toHaveBeenCalledWith(upcoming.id);
  });

  it("reloads the lists after a 409 on cancel and keeps the dialog open with the message", async () => {
    mocked(Services.staffLeaveRequests.cancelStaffLeave).mockRejectedValueOnce(
      new ApiError({
        code: "conflict",
        message: "This request was already approved.",
        status: 409,
        url: "/staff-leave-requests",
      }),
    );
    const { queryClient } = renderWithClient(
      <>
        <UserLoaded />
        <MyLeavePage />
      </>,
    );
    const invalidate = jest.spyOn(queryClient, "invalidateQueries");
    await screen.findByText(USER_LOADED);
    const user = userEvent.setup();

    await user.click(
      await screen.findByRole("button", { name: cancelName("Annual leave", "March 10th, 2099") }),
    );
    const dialog = await screen.findByRole("alertdialog");
    await user.click(within(dialog).getByRole("button", { name: "Cancel request" }));

    expect(
      await within(dialog).findByText(
        "That change conflicts with the current data. Reload and try again.",
      ),
    ).toBeVisible();
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.module(STAFF_LEAVE_QUERY_MODULE),
    });
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.module(LEAVE_BALANCES_QUERY_MODULE),
    });
    expect(screen.getByRole("alertdialog")).toBeInTheDocument();
  });

  it("hides Cancel from a viewer without the update key", async () => {
    asUser(["hr.leave-request.create"]);
    await renderPage();

    await screen.findByRole("row", { name: /^Annual leave/ });
    expect(screen.queryByRole("button", { name: /^Cancel the/ })).not.toBeInTheDocument();
  });

  it("opens the approval timeline in a sheet", async () => {
    const user = await renderPage();

    await user.click(
      await screen.findByRole("button", {
        name: "Open the Study leave request from March 10th, 2099",
      }),
    );

    const sheet = await screen.findByRole("dialog", { name: "Study leave request" });
    expect(within(sheet).getByText("Approval chain")).toBeInTheDocument();
    expect(within(sheet).getByText("Manager: Imran Siddiqui")).toBeInTheDocument();
    // The request's own badge and the step's.
    expect(within(sheet).getAllByText("Rejected")).toHaveLength(2);
  });

  it("shows no balances, and no New request, to a viewer without those keys", async () => {
    asUser([]);
    await renderPage();

    await screen.findByRole("table", { name: "My leave requests" });
    expect(screen.queryByRole("heading", { name: "Balances" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "New request" })).not.toBeInTheDocument();
    expect(Services.leaveBalances.fetchLeaveBalances).not.toHaveBeenCalled();
  });

  it("says the module is off when the server says so", async () => {
    mocked(Services.leaveBalances.fetchLeaveBalances).mockRejectedValue(
      new ApiError({
        code: "module_disabled",
        message: "Module disabled.",
        status: 403,
        url: "/leave-balances",
        details: [],
      }),
    );
    await renderPage();

    expect(
      await screen.findByText("This feature is not enabled for your school."),
    ).toBeInTheDocument();
  });

  it("opens the request form from New request", async () => {
    const user = await renderPage();

    await user.click(screen.getByRole("button", { name: "New request" }));

    expect(await screen.findByRole("dialog", { name: "Request leave" })).toBeInTheDocument();
    await waitFor(() => {
      expect(Services.leaveRequests.fetchLeaveTypes).toHaveBeenCalled();
    });
  });
});
