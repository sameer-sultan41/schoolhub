import { screen, waitFor, within } from "@testing-library/react";
import { toast } from "sonner";

import { queryKeys } from "@/lib/query-client";
import {
  LEAVE_BALANCES_HR_LIST_RESOURCE,
  LEAVE_BALANCES_QUERY_MODULE,
} from "@/services/modules/leave-balances/leave-balances-constant";

import { BalancesSection } from "@/features/hr/config/balances/balances-section";
import {
  adjustBalance,
  adjustment,
  asUser,
  balance,
  fetchAdjustments,
  fetchBalancePage,
  numberedPage,
  renderScreen,
  rowOf,
  stubConfig,
  VIEWER_USER_ID,
} from "./config-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("sonner", () => ({
  toast: { success: jest.fn(), error: jest.fn(), warning: jest.fn() },
}));

jest.mock("@/services", () =>
  jest
    .requireActual<{ configServicesMock: () => unknown }>("./config-services-mock")
    .configServicesMock(),
);

const OWN = balance({
  id: "bal-own",
  staff_name: "Sana Malik",
  staff_user_id: VIEWER_USER_ID,
});

async function renderBalances() {
  const rendered = await renderScreen(<BalancesSection />);
  await screen.findByText("Hina Aslam");
  return rendered;
}

describe("Leave balances", () => {
  beforeEach(() => {
    stubConfig("/hr/balances");
    asUser(["hr.leave-balance.update", "hr.leave-balance.view"]);
    fetchBalancePage.mockResolvedValue(numberedPage([balance(), OWN]));
  });

  it("adjust needs reason", async () => {
    adjustBalance.mockResolvedValue(balance({ adjustment_days: "1.5" }));
    const { user } = await renderBalances();

    await user.click(
      rowOf("Hina Aslam").getByRole("button", { name: "Adjust Hina Aslam's balance" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "Change (days)" }), "1.5");
    await user.click(within(dialog).getByRole("button", { name: "Adjust balance" }));

    expect(await within(dialog).findByText("Give a reason for the change.")).toBeInTheDocument();
    expect(adjustBalance).not.toHaveBeenCalled();

    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Opening balance");
    await user.click(within(dialog).getByRole("button", { name: "Adjust balance" }));

    await waitFor(() => {
      expect(adjustBalance).toHaveBeenCalledWith("bal-1", {
        delta: "1.5",
        reason: "Opening balance",
      });
    });
    expect(toast.success).toHaveBeenCalledWith("Hina Aslam's balance was adjusted.");
  });

  it("refuses a zero or quarter-day change", async () => {
    const { user } = await renderBalances();

    await user.click(
      rowOf("Hina Aslam").getByRole("button", { name: "Adjust Hina Aslam's balance" }),
    );
    const dialog = await screen.findByRole("dialog");
    await user.type(within(dialog).getByRole("textbox", { name: "Change (days)" }), "0.25");
    await user.type(within(dialog).getByRole("textbox", { name: "Reason" }), "Typo");
    await user.click(within(dialog).getByRole("button", { name: "Adjust balance" }));

    expect(
      await within(dialog).findByText("Enter a change in whole or half days, not zero."),
    ).toBeInTheDocument();
    expect(adjustBalance).not.toHaveBeenCalled();
  });

  it("adjust disabled on own balance", async () => {
    await renderBalances();

    const own = rowOf("Sana Malik").getByRole("button", { name: "Adjust Sana Malik's balance" });
    expect(own).toBeDisabled();
    expect(own).toHaveAttribute("title", "You can't adjust your own balance.");
    expect(
      rowOf("Hina Aslam").getByRole("button", { name: "Adjust Hina Aslam's balance" }),
    ).toBeEnabled();
  });

  it("shows a balance's adjustment history, newest first as the server sends it", async () => {
    fetchAdjustments.mockResolvedValue(
      numberedPage([
        adjustment(),
        adjustment({ id: "audit-2", actor_name: null, delta: "-1.0", reason: "Correction" }),
      ]),
    );
    const { user } = await renderBalances();

    await user.click(
      rowOf("Hina Aslam").getByRole("button", { name: "Hina Aslam's adjustment history" }),
    );

    const history = await screen.findByRole("list", { name: "Adjustments, newest first" });
    const items = within(history).getAllByRole("listitem");
    expect(items[0]).toHaveTextContent("2.0 days by Omar Raza");
    expect(items[0]).toHaveTextContent("Opening balance");
    expect(items[1]).toHaveTextContent("-1.0 days by a removed user");
    expect(fetchAdjustments).toHaveBeenCalledWith("bal-1", { page: 1, pageSize: 10 });
  });

  it("pages the adjustment history by number", async () => {
    fetchAdjustments.mockImplementation((_id, query) =>
      Promise.resolve(
        query.page === 2
          ? numberedPage([adjustment({ id: "audit-9", reason: "Older change" })], {
              page: 2,
              totalPages: 2,
            })
          : numberedPage([adjustment()], { totalPages: 2 }),
      ),
    );
    const { user } = await renderBalances();
    await user.click(
      rowOf("Hina Aslam").getByRole("button", { name: "Hina Aslam's adjustment history" }),
    );
    const sheet = await screen.findByRole("dialog");
    await within(sheet).findByText("Opening balance");

    await user.click(within(sheet).getByRole("button", { name: "Next" }));

    expect(await within(sheet).findByText("Older change")).toBeInTheDocument();
    expect(fetchAdjustments).toHaveBeenLastCalledWith("bal-1", { page: 2, pageSize: 10 });
  });

  it("reads the page in the URL as a page number", async () => {
    stubConfig("/hr/balances?page=2");
    fetchBalancePage.mockResolvedValue(numberedPage([balance(), OWN], { page: 2, totalPages: 2 }));
    await renderBalances();

    expect(fetchBalancePage).toHaveBeenCalledWith(expect.objectContaining({ page: 2 }));
  });

  it("reads HR's balances under a key of its own, not My leave's", async () => {
    const { queryClient } = await renderBalances();

    const hrList = queryClient.getQueryCache().findAll({
      queryKey: queryKeys.list(LEAVE_BALANCES_QUERY_MODULE, LEAVE_BALANCES_HR_LIST_RESOURCE),
    });
    expect(hrList.length).toBeGreaterThan(0);
  });
});
