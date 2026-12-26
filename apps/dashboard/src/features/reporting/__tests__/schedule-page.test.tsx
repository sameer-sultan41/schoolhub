import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SchedulePage } from "@/features/reporting/schedules/schedule-page";
import { Services } from "@/services";
import {
  reportSchedule,
  SCHEDULE_ID,
  scheduleRun,
} from "@/services/modules/reporting/schedules/__tests__/schedules-fixtures";
import { mocked, numberedPage } from "@/test-fixtures/list-screen";
import { refetchAll, renderWithClient, renderWithProviders } from "@/test-utils";
import { asUser, refusal, SCHEDULER, stubReporting } from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const fetchSchedule = mocked(Services.reportSchedules.fetchSchedule);
const fetchRunPage = mocked(Services.reportSchedules.fetchRunPage);
const deleteSchedule = mocked(Services.reportSchedules.deleteSchedule);

const router = () =>
  jest.requireMock<{ useRouter: () => { replace: jest.Mock } }>("next/navigation").useRouter();

const NAME = "December collection";
const SHOW = /^Show the recipients of/;

function renderPage() {
  renderWithProviders(<SchedulePage scheduleId={SCHEDULE_ID} />);
  return userEvent.setup();
}

describe("SchedulePage", () => {
  beforeEach(() => {
    stubReporting(`/reports/schedules/${SCHEDULE_ID}`);
    asUser(SCHEDULER);
    fetchSchedule.mockResolvedValue(reportSchedule());
    fetchRunPage.mockResolvedValue(numberedPage([scheduleRun()]));
  });

  it("skipped recipients are listed with a reason", async () => {
    const user = renderPage();
    expect(await screen.findByText("Finished, some were skipped")).toBeInTheDocument();
    expect(screen.getByText("1 delivered, 1 skipped")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: SHOW }));

    const people = within(screen.getByRole("list", { name: /^Recipients of/ })).getAllByRole(
      "listitem",
    );
    expect(people[0]).toHaveTextContent(/Ayesha Khan.*Delivered.*Dec 21, 2026, 7:31\sAM/);
    expect(people[1]).toHaveTextContent(/Bilal Ahmed.*Skipped.*They may not see this report\./);
  });

  it("does not call a run finished when nobody received it", async () => {
    const [, skipped] = scheduleRun().deliveries;
    fetchRunPage.mockResolvedValue(
      numberedPage([scheduleRun({ deliveries: skipped ? [skipped] : [] })]),
    );
    renderPage();

    expect(await screen.findByText("Finished, nobody received it")).toBeInTheDocument();
  });

  it("gives the reason of a failed run", async () => {
    fetchRunPage.mockResolvedValue(
      numberedPage([scheduleRun({ status: "failed", reason: "no_matching_term", deliveries: [] })]),
    );
    renderPage();

    expect(
      await screen.findByText("The school calendar has no term for its period."),
    ).toBeInTheDocument();
    expect(screen.getByText("Nobody")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: SHOW })).not.toBeInTheDocument();
  });

  it("shows who it goes to, and why it is paused", async () => {
    fetchSchedule.mockResolvedValue(
      reportSchedule({ is_active: false, paused_reason: "owner_inactive", next_run_at: null }),
    );
    renderPage();

    expect(await screen.findByText("Nothing is sent until you resume it.")).toBeInTheDocument();
    expect(screen.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(screen.getByText("Role: Principal")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Resume" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Pause" })).not.toBeInTheDocument();
  });

  it("goes back to the list once deleted", async () => {
    deleteSchedule.mockResolvedValue(undefined);
    const user = renderPage();
    await user.click(await screen.findByRole("button", { name: "Delete" }));

    const dialog = within(
      screen.getByRole("alertdialog", { name: `Delete the schedule for ${NAME}?` }),
    );
    await user.click(dialog.getByRole("button", { name: "Delete" }));

    await waitFor(() => {
      expect(router().replace).toHaveBeenCalledWith("/reports/schedules");
    });
  });

  it("says a schedule that is gone or someone else's was not found", async () => {
    fetchSchedule.mockRejectedValue(refusal(404, "not_found"));
    renderPage();

    expect(await screen.findByText("Schedule not found")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Delete" })).not.toBeInTheDocument();
  });

  it("keeps the schedule on screen when a refresh fails, unless it is refused", async () => {
    const { queryClient } = renderWithClient(<SchedulePage scheduleId={SCHEDULE_ID} />);
    expect(await screen.findByRole("heading", { name: NAME })).toBeInTheDocument();

    fetchSchedule.mockRejectedValue(refusal(500, "server_error"));
    await refetchAll(queryClient);
    expect(screen.getByRole("heading", { name: NAME })).toBeInTheDocument();

    fetchSchedule.mockRejectedValue(refusal(404, "not_found"));
    await refetchAll(queryClient);
    expect(screen.getByText("Schedule not found")).toBeInTheDocument();
  });
});
