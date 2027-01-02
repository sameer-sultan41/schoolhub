import { onlineManager } from "@tanstack/react-query";
import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";

import { ScheduleFormDialog } from "@/features/reporting/schedules/schedule-form-dialog";
import { Services, type ReportScheduleRecord, type SavedReportRecord } from "@/services";
import {
  byMethod,
  outstandingAging,
} from "@/services/modules/reporting/catalog/__tests__/catalog-fixtures";
import {
  oldAgingReport,
  savedReport,
} from "@/services/modules/reporting/saved-reports/__tests__/saved-reports-fixtures";
import {
  AYESHA,
  PRINCIPALS,
  reportSchedule,
  SCHEDULE_ID,
} from "@/services/modules/reporting/schedules/__tests__/schedules-fixtures";
import { mocked, pick } from "@/test-fixtures/list-screen";
import { renderWithProviders } from "@/test-utils";
import { asUser, fetchReport, refusal, SCHEDULER, stubReporting } from "./reporting-test-support";

jest.mock("next/navigation", () => {
  const testUtils = jest.requireActual<{ createNavigationMock: () => unknown }>("@/test-utils");
  return testUtils.createNavigationMock();
});

jest.mock("@/services", () =>
  jest
    .requireActual<{ reportingServicesMock: () => unknown }>("./reporting-services-mock")
    .reportingServicesMock(),
);

const createSchedule = mocked(Services.reportSchedules.createSchedule);
const updateSchedule = mocked(Services.reportSchedules.updateSchedule);
const fetchRecipientOptions = mocked(Services.reportSchedules.fetchRecipientOptions);
const onClose = jest.fn();

function renderForm(
  props: { savedReport: SavedReportRecord } | { schedule: ReportScheduleRecord } = {
    savedReport: savedReport(),
  },
) {
  renderWithProviders(<ScheduleFormDialog {...props} onClose={onClose} />);
  return userEvent.setup();
}

/** Fills everything the new-schedule form leaves open. */
async function fill(user: ReturnType<typeof userEvent.setup>) {
  await waitFor(() => {
    expect(screen.getByRole("combobox", { name: "File" })).toHaveTextContent("Choose a file");
  });
  await pick(user, "File", "PDF");
  await user.click(screen.getByRole("button", { name: "Add a person or role" }));
  await user.click(await screen.findByRole("button", { name: /^Ayesha Khan/ }));
}

const save = () => screen.getByRole("button", { name: "Save" });

describe("ScheduleFormDialog", () => {
  beforeEach(() => {
    stubReporting("/reports/saved");
    asUser(SCHEDULER);
    fetchRecipientOptions.mockResolvedValue({
      users: [{ id: AYESHA.id, label: AYESHA.name }],
      roles: [{ id: PRINCIPALS.id, label: PRINCIPALS.name }],
    });
  });

  afterEach(() => {
    onlineManager.setOnline(true);
  });

  it("double submit creates one schedule", async () => {
    let answer: (value: ReportScheduleRecord) => void = () => undefined;
    createSchedule.mockReturnValue(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    const user = renderForm();
    await fill(user);

    await user.dblClick(save());

    await waitFor(() => {
      expect(createSchedule).toHaveBeenCalledTimes(1);
    });
    answer(reportSchedule());
    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(createSchedule).toHaveBeenCalledTimes(1);
  });

  it("names the school's time zone, and refuses a time off the quarter hour", async () => {
    const user = renderForm();
    const time = await screen.findByLabelText("Time at the school (Asia/Karachi)");
    await fill(user);

    fireEvent.change(time, { target: { value: "07:31" } });
    await user.click(save());

    expect(await screen.findByText("Choose a quarter hour, such as 07:30.")).toBeInTheDocument();
    expect(createSchedule).not.toHaveBeenCalled();
  });

  it("names the school's time zone, not the one the schedule was last planned in", async () => {
    renderForm({ schedule: reportSchedule({ timezone: "Europe/London" }) });

    expect(await screen.findByLabelText("Time at the school (Asia/Karachi)")).toBeInTheDocument();
  });

  it("names the schedule's time zone to someone who cannot read the school's", async () => {
    asUser(SCHEDULER.filter((key) => key !== "school.settings.view"));
    renderForm({ schedule: reportSchedule({ timezone: "Europe/London" }) });

    expect(await screen.findByLabelText("Time at the school (Europe/London)")).toBeInTheDocument();
  });

  it("says that a report with chosen dates sends the same dates every time", async () => {
    const period = { name: "custom", start_date: "2026-11-01", end_date: "2026-11-30" } as const;
    renderForm({ savedReport: savedReport({ config: { filters: {}, period } }) });

    expect(await screen.findByText(/This report has fixed dates/)).toBeInTheDocument();
  });

  it("does not speak of fixed dates for an old aging report, which now shows today", async () => {
    fetchReport.mockResolvedValue(outstandingAging());
    renderForm({ savedReport: oldAgingReport() });

    // The files come from the same definition, so it has loaded.
    await waitFor(() => {
      expect(screen.getByRole("combobox", { name: "File" })).toHaveTextContent("Choose a file");
    });
    expect(screen.queryByText(/This report has fixed dates/)).not.toBeInTheDocument();
  });

  it("does not speak of fixed dates for a named period", () => {
    renderForm();

    expect(screen.queryByText(/This report has fixed dates/)).not.toBeInTheDocument();
  });

  it("says what happens to the 31st in a shorter month", async () => {
    const user = renderForm();
    await pick(user, "How often", "Every month");
    expect(screen.queryByText(/In a shorter month/)).not.toBeInTheDocument();

    await pick(user, "Day of the month", "31");

    expect(screen.getByText("In a shorter month it is sent on the last day.")).toBeInTheDocument();
  });

  it("offers only the report's own file types", async () => {
    fetchReport.mockResolvedValue(byMethod({ formats: ["csv", "xlsx"] }));
    const user = renderForm();
    const file = screen.getByRole("combobox", { name: "File" });
    await waitFor(() => {
      expect(file).toHaveTextContent("Choose a file type");
    });

    await user.click(file);

    const options = await screen.findAllByRole("option");
    expect(options.map(({ textContent }) => textContent)).toEqual(["CSV", "XLSX"]);
  });

  it("keeps the form and shows each refusal", async () => {
    const issue = "A schedule sends to at most 50 people.";
    createSchedule.mockRejectedValueOnce(refusal(409, "schedule_limit_reached"));
    createSchedule.mockRejectedValueOnce(
      refusal(422, "domain_rule_violation", [{ field: "recipients", issue }]),
    );
    const user = renderForm();
    await fill(user);

    await user.click(save());
    expect(await screen.findByText(/as many active report schedules/)).toBeInTheDocument();
    await user.click(save());

    expect(await screen.findByText(issue)).toBeInTheDocument();
    expect(screen.queryByText(/as many active report schedules/)).not.toBeInTheDocument();
    expect(screen.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it("keeps what was typed when it is saved offline, and says so at once", async () => {
    createSchedule.mockRejectedValue(refusal(0, "network_error"));
    const user = renderForm();
    await fill(user);
    onlineManager.setOnline(false);

    await user.click(save());

    expect(await screen.findByText(/We could not reach the server/)).toBeInTheDocument();
    expect(screen.getByText("Ayesha Khan")).toBeInTheDocument();
    expect(screen.getByRole("combobox", { name: "File" })).toHaveTextContent("PDF");
    expect(onClose).not.toHaveBeenCalled();
  });

  it("closes without a request when the same people are only listed in another order", async () => {
    const schedule = reportSchedule({
      recipient_users: [AYESHA, { id: "bilal-id", name: "Bilal Ahmed" }],
    });
    const user = renderForm({ schedule });
    await user.click(screen.getByRole("button", { name: "Remove Ayesha Khan" }));
    await user.click(screen.getByRole("button", { name: "Add a person or role" }));
    await user.click(await screen.findByRole("button", { name: /^Ayesha Khan/ }));

    await user.click(save());

    await waitFor(() => {
      expect(onClose).toHaveBeenCalledTimes(1);
    });
    expect(updateSchedule).not.toHaveBeenCalled();
  });

  it("keeps a recipient that is no longer available, without showing its id", async () => {
    updateSchedule.mockResolvedValue(reportSchedule());
    const schedule = reportSchedule({ recipient_users: [{ id: "gone-id", name: null }] });
    const user = renderForm({ schedule });
    const recipients = within(screen.getByRole("group", { name: "Send to" }));
    expect(recipients.getByText("No longer available")).toBeInTheDocument();
    expect(recipients.queryByText(/gone-id/)).not.toBeInTheDocument();
    expect(save()).toBeDisabled();

    await pick(user, "How often", "Every day");
    await user.click(save());

    await waitFor(() => {
      expect(updateSchedule).toHaveBeenCalledWith(SCHEDULE_ID, { frequency: "daily" });
    });
  });
});
