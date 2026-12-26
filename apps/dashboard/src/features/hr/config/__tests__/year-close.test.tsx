import { fireEvent, screen, waitFor, within } from "@testing-library/react";

import type { BackgroundJobRecord } from "@/services/modules/jobs/jobs-service";

import { BalancesSection } from "@/features/hr/config/balances/balances-section";
import {
  asUser,
  balance,
  fetchBalancePage,
  fetchJob,
  numberedPage,
  renderScreen,
  startYearClose,
  stubConfig,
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

function job(result: Record<string, unknown>): BackgroundJobRecord {
  return {
    id: "job-1",
    job_type: "hr-leave.year-close",
    created_at: "2026-12-20T09:00:00Z",
    started_at: "2026-12-20T09:00:01Z",
    status: "succeeded",
    progress: 100,
    result,
    error: null,
  };
}

const DONE = { closed: 4, carried_total: "6.5", deferred_reason: null, failed: 0, overdrawn: [] };

async function closeYear() {
  const { user } = await renderScreen(<BalancesSection />);
  await screen.findByText("Hina Aslam");
  await user.click(screen.getByRole("button", { name: "Close leave year" }));
  const dialog = await screen.findByRole("dialog", { name: "Close a leave year" });
  return { user, dialog };
}

describe("Close leave year", () => {
  beforeEach(() => {
    stubConfig("/hr/balances");
    asUser(["hr.leave-balance.update"]);
    fetchBalancePage.mockResolvedValue(numberedPage([balance()]));
    startYearClose.mockResolvedValue({ job_id: "job-1", status: "queued" });
  });

  it("asks for the year's last day before it starts", async () => {
    const { user, dialog } = await closeYear();

    await user.click(within(dialog).getByRole("button", { name: "Close year" }));

    expect(
      await within(dialog).findByText("Choose the leave year's last day."),
    ).toBeInTheDocument();
    expect(startYearClose).not.toHaveBeenCalled();
  });

  it("year close shows deferral", async () => {
    fetchJob.mockResolvedValue(job({ ...DONE, closed: 0, deferred_reason: "no_next_session" }));
    const { user, dialog } = await closeYear();

    fireEvent.change(within(dialog).getByLabelText("Last day of the leave year"), {
      target: { value: "2026-12-31" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Close year" }));

    expect(await within(dialog).findByText("Year close deferred")).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "The next academic session hasn't been created yet, so there is no next leave year to carry days into. Create the session, then close the year again.",
      ),
    ).toBeInTheDocument();
    expect(startYearClose).toHaveBeenCalledWith("2026-12-31");
    expect(fetchJob).toHaveBeenCalledWith("job-1");
  });

  it("shows the counts when the year closes, and reloads the balances", async () => {
    fetchJob.mockResolvedValue(
      job({
        ...DONE,
        overdrawn: [{ balance_id: "b", leave_type_name: "Annual", shortfall: "1.0" }],
      }),
    );
    const { user, dialog } = await closeYear();
    const reads = fetchBalancePage.mock.calls.length;

    fireEvent.change(within(dialog).getByLabelText("Last day of the leave year"), {
      target: { value: "2026-12-31" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Close year" }));

    expect(
      await within(dialog).findByText("4 balances closed; 6.5 days carried forward."),
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "1 balance starts the new year short: more leave was taken than the year allowed.",
      ),
    ).toBeInTheDocument();
    expect(within(dialog).queryByText("Year close deferred")).not.toBeInTheDocument();
    await waitFor(() => {
      expect(fetchBalancePage.mock.calls.length).toBeGreaterThan(reads);
    });
  });

  it("shows its own failure message, never the job's raw error", async () => {
    fetchJob.mockResolvedValue({
      ...job({}),
      status: "failed",
      result: null,
      error: "IntegrityError: duplicate key",
    });
    const { user, dialog } = await closeYear();

    fireEvent.change(within(dialog).getByLabelText("Last day of the leave year"), {
      target: { value: "2026-12-31" },
    });
    await user.click(within(dialog).getByRole("button", { name: "Close year" }));

    expect(await within(dialog).findByText("The year close failed.")).toBeInTheDocument();
    expect(within(dialog).queryByText(/IntegrityError/)).not.toBeInTheDocument();
  });
});
