import { onlineManager } from "@tanstack/react-query";
import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { SchedulesScreen } from "@/features/reporting/schedules/schedules-screen";
import { Services } from "@/services";
import {
  reportSchedule,
  SCHEDULE_ID,
} from "@/services/modules/reporting/schedules/__tests__/schedules-fixtures";
import { lastArg, mocked, numberedPage, pick, rowOf } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";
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

const fetchSchedulePage = mocked(Services.reportSchedules.fetchSchedulePage);
const pauseSchedule = mocked(Services.reportSchedules.pauseSchedule);
const deleteSchedule = mocked(Services.reportSchedules.deleteSchedule);
const resumeSchedule = mocked(Services.reportSchedules.resumeSchedule);

const NAME = "December collection";
const paused = reportSchedule({
  is_active: false,
  paused_reason: "owner_lost_access",
  next_run_at: null,
});

function renderScreen() {
  renderWithProviders(<SchedulesScreen />);
  return userEvent.setup();
}

describe("SchedulesScreen", () => {
  beforeEach(() => {
    stubReporting("/reports/schedules");
    asUser(SCHEDULER);
    fetchSchedulePage.mockResolvedValue(numberedPage([reportSchedule()]));
  });

  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("shows when a report goes out on the school's clock", async () => {
    renderScreen();

    expect(await screen.findByRole("link", { name: NAME })).toHaveAttribute(
      "href",
      `/reports/schedules/${SCHEDULE_ID}`,
    );
    const row = rowOf(NAME);
    expect(row.getByText(/Every Monday at 7:30\sAM/)).toBeInTheDocument();
    expect(row.getByText(/Dec 28, 2026, 7:30\sAM/)).toBeInTheDocument();
    expect(row.getByText("Not sent yet")).toBeInTheDocument();
  });

  it("paused schedule shows why", async () => {
    fetchSchedulePage.mockResolvedValue(numberedPage([paused]));
    renderScreen();

    expect(await screen.findByText("Paused")).toBeInTheDocument();
    const row = rowOf(NAME);
    expect(
      row.getByText("Paused because its owner may no longer send this report."),
    ).toBeInTheDocument();
    expect(row.getByText("None while paused")).toBeInTheDocument();
    expect(row.getByRole("button", { name: `Resume ${NAME}` })).toBeInTheDocument();
  });

  it("pauses a schedule and reads the list again", async () => {
    pauseSchedule.mockResolvedValue(paused);
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Pause ${NAME}` }));
    fetchSchedulePage.mockResolvedValue(numberedPage([paused]));

    await user.click(screen.getByRole("button", { name: "Pause" }));

    const resume = await screen.findByRole("button", { name: `Resume ${NAME}` });
    await waitFor(() => {
      expect(resume).toHaveFocus();
    });
    expect(pauseSchedule).toHaveBeenCalledWith(SCHEDULE_ID);
  });

  it("keeps the dialog open with the reason when the school has no schedule left", async () => {
    fetchSchedulePage.mockResolvedValue(numberedPage([paused]));
    resumeSchedule.mockRejectedValue(refusal(409, "schedule_limit_reached"));
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Resume ${NAME}` }));

    const dialog = within(screen.getByRole("alertdialog", { name: `Resume ${NAME}?` }));
    await user.click(dialog.getByRole("button", { name: "Resume" }));

    expect(await dialog.findByText(/as many active report schedules/)).toBeInTheDocument();
  });

  it("asks at once when offline, instead of holding the request back", async () => {
    pauseSchedule.mockRejectedValue(refusal(0, "network_error"));
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Pause ${NAME}` }));
    onlineManager.setOnline(false);

    await user.click(screen.getByRole("button", { name: "Pause" }));

    expect(await screen.findByText(/We could not reach the server/)).toBeInTheDocument();
  });

  it("lets someone who oversees them pause another person's schedule, and nothing more", async () => {
    asUser([...SCHEDULER, "reports.report-schedule.oversee"]);
    fetchSchedulePage.mockResolvedValue(
      numberedPage([reportSchedule({ is_own: false, owner_name: "Sana Malik" })]),
    );
    const user = renderScreen();

    await user.click(await screen.findByRole("button", { name: `Pause ${NAME}` }));
    expect(screen.getByText(/You cannot resume it for them/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));

    for (const action of ["Resume", "Edit", "Delete"]) {
      expect(screen.queryByRole("button", { name: `${action} ${NAME}` })).not.toBeInTheDocument();
    }
    await pick(user, "Whose schedules", "Other people's");
    await waitFor(() => {
      expect(lastArg(fetchSchedulePage)).toEqual(expect.objectContaining({ mine: false }));
    });
  });

  it("lets someone who oversees them delete a schedule its owner can no longer use", async () => {
    // The delete key covers only a person's own.
    asUser([
      ...SCHEDULER.filter((key) => key !== "reports.report-schedule.delete"),
      "reports.report-schedule.oversee",
    ]);
    fetchSchedulePage.mockResolvedValue(
      numberedPage([reportSchedule({ is_own: false, owner_can_send: false })]),
    );
    deleteSchedule.mockRejectedValue(refusal(409, "conflict"));
    const user = renderScreen();
    await user.click(await screen.findByRole("button", { name: `Delete ${NAME}` }));

    const dialog = within(
      screen.getByRole("alertdialog", { name: `Delete the schedule for ${NAME}?` }),
    );
    await user.click(dialog.getByRole("button", { name: "Delete" }));

    // The owner got their access back in the meantime.
    expect(
      await dialog.findByText("Its owner can still use this schedule. Pause it instead."),
    ).toBeInTheDocument();
    expect(deleteSchedule).toHaveBeenCalledWith(SCHEDULE_ID);
  });

  it("offers no owner filter to someone who sees only their own", async () => {
    renderScreen();

    expect(await screen.findByRole("link", { name: NAME })).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "Status" })).toBeInTheDocument();
    expect(screen.queryByRole("combobox", { name: "Whose schedules" })).not.toBeInTheDocument();
  });

  it("points an empty list at the saved reports", async () => {
    fetchSchedulePage.mockResolvedValue(numberedPage([]));
    renderScreen();

    expect(await screen.findByRole("link", { name: "Open saved reports" })).toHaveAttribute(
      "href",
      "/reports/saved",
    );
  });
});
